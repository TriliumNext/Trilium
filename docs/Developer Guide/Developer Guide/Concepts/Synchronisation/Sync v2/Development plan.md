# Development plan
Sync v2 is built on `main` in small steps behind a flag, not on a branch that lives for months. Code that is merged reaches nightly builds and releases, so the rules below keep it away from users until it is ready.

## Rules

1.  **A document uses v1 or v2, never both.** Converting a document is a step in one direction, once all its devices are updated. Before that, v2 can watch and compare, but never applies changes to notes.
2.  **Nothing runs or loads unless v2 is enabled.** v2 loads with a dynamic `import()`, so that it stays out of the startup of the server and the desktop app, and out of the worker of the standalone version. A dependency added to core reaches the standalone bundle, which is the cost to weigh.
3.  **The flag belongs to the device.** `getPlatform().getEnv("TRILIUM_SYNC_V2")`, or an option that isn't synced. Not `experimentalFeatures`: it is synced, so v1 would enable v2 on other devices in the middle of their work.
4.  **New modules, few hooks.** v2 touches the files of v1 in one or two places: where changes are recorded, and the check of the flag. This keeps conflicts with other work small.
5.  **The tables of v2 are in the same database.** A change must enter the outbox in the same transaction as the entity. The server and the standalone version use SQLite in WAL mode, where an attached second file doesn't commit atomically with the first.
6.  **No migration while v2 is experimental.** v2 creates its tables, with the prefix `sync2_`, with `CREATE TABLE IF NOT EXISTS` when it is enabled. A migration comes with the release, so that each revision of the design doesn't need one.
7.  **No changelog entry** until users can notice something. Users of nightly builds get v2 only by setting the flag, and v2 warns that it is experimental.

## Steps

### 1\. The protocol library

A new package, such as `packages/sync-protocol`: the format of changes, register keys, the rules for accepting and rejecting, compaction and delivery by scope. Plain TypeScript with an interface for storage, without any link to Trilium.

### 2\. The simulation

Several devices and a relay in one process, over a network under the control of the test: messages reordered or dropped, partitions, clocks that differ, restarts, devices with different versions. It checks two properties: all devices end up with the same data, and no edit is lost without a record of the conflict.

Every later step runs against it, so it comes early.

### 3\. The relay

On top of step 1, in two hosts: `apps/server` behind the flag, and `apps/sync-relay-cloudflare` with a Durable Object and R2. Both pass the same contract tests.

### 4\. Crypto and device keys

The document key, envelope encryption, Ed25519 device keys and pairing, through `getCrypto()`. This step also checks which targets support the algorithms in WebCrypto.

### 5\. Shadow mode

On real devices, v2 derives register writes from the `entity_changes` of v1 and the changes of the rows, synchronizes them with a development relay, and computes the state it would have, without applying anything. It reports where that state differs from the real state of v1.

*   This tests v2 on real data from the start, without any risk to the notes.
*   Every difference at a conflict is an edit that v1 lost without telling the user, which measures how often <a class="reference-link" href="Problems%20with%20v1.md">Problems with v1</a> actually happen.

### 6\. v2 in charge of test documents

_Convert this document to v2_: one device creates the document key and uploads the latest write of every register as the start of the log. Then the other devices pair. The merges for each note type come in this step, code and text first, the text editor last.

### 7\. Release

v2 becomes the default for new setups, with a migration and the pages of the _Trilium database format_. Existing documents can convert, and v1 stays for the others.

Synchronization for several users comes after the branch for multiple users is merged. Steps 1 to 4 touch nothing that the branch changes, so they can start at once. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## In the meantime

One small change to v1 is worth making anyway: start a sync a few seconds after a local change, instead of waiting for the 60-second timer. A notice of new changes from the server over long polling isn't worth building, as v2 replaces it.