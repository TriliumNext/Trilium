# Sync v2
Sync v2 is the planned successor of the current synchronization protocol, described in <a class="reference-link" href="../Synchronisation.md">Synchronisation</a>. It replaces the comparison of dates with a shared order of changes, so that all devices end up with the same data by construction, and a conflict is settled by the device that caused it instead of being lost.

> [!IMPORTANT]
> Sync v2 is in development. The package `packages/sync-protocol` has a part of the protocol, and Trilium doesn't use it yet. These pages describe the target and the decisions behind it, and change as the design is tested. The current protocol stays the only one that changes data until a document is converted.

## The idea in short

*   A **relay** puts every change into one order and stores it. It can't read the changes, which are encrypted on the devices.
*   Every device is a **replica**: it holds the keys of the document, reads the notes and writes changes.
*   A change says which version of each field it is based on. If another device changed that field in the meantime, the relay rejects the change, and the device merges the two versions and sends the result.
*   Every device applies the accepted changes in the same order, so all devices hold the same data. Nothing has to find and repair differences afterwards.
*   The relay sends accepted changes to the other devices at once, over a WebSocket.

```mermaid
sequenceDiagram
    participant A as Device A
    participant R as Relay
    participant B as Device B
    A->>R: title, based on 41
    R->>A: accepted as 42
    R->>B: change 42
    B->>R: title, based on 41
    R->>B: rejected, the title is at 42
    Note over B: Merges its title<br>with change 42
    B->>R: title, based on 42
    R->>B: accepted as 43
    R->>A: change 43
```

## The pages

**Why**

*   <a class="reference-link" href="Sync%20v2/Problems%20with%20v1.md">Problems with v1</a>: what the current protocol gets wrong, and which of it Sync v2 removes.

**Design**

*   <a class="reference-link" href="Sync%20v2/Replicas%20and%20relays.md">Replicas and relays</a>: the two roles, and the trusted and blind modes of a relay.
*   <a class="reference-link" href="Sync%20v2/Changes%20and%20registers.md">Changes and registers</a>: what a change contains, and how an entity is split into fields.
*   <a class="reference-link" href="Sync%20v2/Conflicts%20and%20merges.md">Conflicts and merges</a>: accepting and rejecting changes, the types of conflicts and how each is resolved, and the note tree.
*   <a class="reference-link" href="Sync%20v2/Examples.md">Examples</a>: a single change and several conflicts, step by step, with the values that each part sees.
*   <a class="reference-link" href="Sync%20v2/Transport.md">Transport</a>: the WebSocket, the HTTP fallback and blobs.
*   <a class="reference-link" href="Sync%20v2/Wire%20format.md">Wire format</a>: how messages and changes are written as bytes.
*   <a class="reference-link" href="Sync%20v2/Encryption%20and%20devices.md">Encryption and devices</a>: keys, pairing and revocation.
*   <a class="reference-link" href="Sync%20v2/Setting%20up%20a%20document.md">Setting up a document</a>: the first device, adding a device, and converting a v1 document.
*   <a class="reference-link" href="Sync%20v2/Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>: devices that hold only some subtrees, and sharing with other people.
*   <a class="reference-link" href="Sync%20v2/Compaction%20and%20erasure.md">Compaction and erasure</a>: how the log stays small, how a new device starts, and how erased data leaves the relay.
*   <a class="reference-link" href="Sync%20v2/Checks.md">Checks</a>: how devices find a relay that forks its log, a bug or a damaged database.
*   <a class="reference-link" href="Sync%20v2/Backups%20and%20restores.md">Backups and restores</a>: a relay or a device that goes back to an older state, and undoing changes on all devices.
*   <a class="reference-link" href="Sync%20v2/Compatibility%20between%20versions.md">Compatibility between versions</a>: devices with different versions of Trilium.

**Hosts and neighbors**

*   <a class="reference-link" href="Sync%20v2/Cloudflare%20relay.md">Cloudflare relay</a>: a relay on Durable Objects and R2.
*   <a class="reference-link" href="Sync%20v2/Multiple%20users.md">Multiple users</a>: how Sync v2 fits the support for several users on one server.

**Work**

*   <a class="reference-link" href="Sync%20v2/Development%20plan.md">Development plan</a>: how Sync v2 is built on `main` without reaching users before it is ready.
*   <a class="reference-link" href="Sync%20v2/Open%20questions.md">Open questions</a>: what isn't decided yet.

## Terms

*   **Replica**: a full Trilium that holds the keys of its scopes, such as a desktop app, the mobile app, the standalone version or a server with its web interface.
*   **Relay**: the service that orders, stores and forwards changes, and stores blobs.
*   **Register**: one field of an entity that is a unit of conflict, such as the title of a note.
*   **Change**: a group of register writes that the relay accepts or rejects as a whole.
*   **Log**: the list of the accepted changes of a document, in the order in which its relay accepted them.
*   **Log ID**: a random ID that tells a log from the one that a restored relay continues.
*   **Sequence number (`seq`)**: the position of an accepted change in the log.
*   **Cursor**: the position in the log up to which a device has applied the changes: a log ID and a sequence number.
*   **Head**: the sequence number of the last accepted write of a register.
*   **Last read**: the sequence number of the last accepted change that depends on a register without writing it.
*   **Base**: what a change depends on: for each register it writes or reads, the last write that the device knew.
*   **Conflict**: a change that the relay rejects, because another device changed something that it depends on, or depends on something that it changes. There are three types, described in <a class="reference-link" href="Sync%20v2/Conflicts%20and%20merges.md">Conflicts and merges</a>:
    *   **Edit conflict**: two devices wrote the same register, such as the title of a note.
    *   **Dependency conflict**: one device removed or changed what the change of the other depends on, such as a note that was deleted on one device and edited on the other.
    *   **Tree conflict**: two devices rearranged the note tree, and both changes together could form a cycle.
*   **Resolution**: how the device settles a conflict. It merges both versions, keeps one of them, pushes its change again, drops it, or asks the user.
*   **Merge**: a resolution that combines both edits into one value. Not every conflict can be merged.
*   **Log hash**: a hash of the accepted changes of a scope, which shows whether two devices received the same log.
*   **State hash**: a hash of the current values of a scope, which shows whether two devices hold the same data.
*   **Scope**: a subtree with its own key, which a device can hold or leave out.
*   **Name key**: the key that turns the IDs of registers and entities into names for the relay. It never changes, and opens nothing.
*   **Chunk**: a blob that is too large for the value of its register, or a part of one, as the relay stores it: encrypted, under a random ID.
*   **Scope key**: a pair of keys for a scope. The private half opens its changes and blobs, and the public half encrypts for it. Revoking a device creates a new **generation** of it.
*   **Owner key**: the key that approves adding and revoking devices. It opens only with the password of the user or with the **recovery key**, which the user keeps outside the devices.
*   **Trusted mode**: a relay that is also a replica, and can read and check the notes.
*   **Blind mode**: a relay that only sees encrypted changes.

## Goals

*   No edit is lost without the user knowing. A conflict that can't be merged keeps both versions.
*   All devices converge without checks and repairs after the fact. Checks only find bugs, damage and a relay in bad faith.
*   Changes reach the other devices within a second.
*   A relay run by somebody else, such as Cloudflare, can't read the notes.
*   A device can hold only a part of the document.
*   Devices with different versions of Trilium can synchronize.

## Why it works this way

*   **The relay orders, the devices merge.** A relay that doesn't read the content can still decide whether a change is based on the latest version. The merge then runs on one device only, so it doesn't have to give the same result on every device and version, and can be improved freely.
*   **Registers instead of rows.** A change of the title and a change of the content of the same note don't conflict.
*   **Clocks don't decide conflicts.** The order of the relay does, so a device with a wrong clock can't win or lose an edit because of it. The only exception is the state of reminders and notifications, where the time is what counts. Dates are still used for other things, such as sorting and erasing. See _What uses the dates_ in <a class="reference-link" href="Sync%20v2/Changes%20and%20registers.md">Changes and registers</a>.
*   **The same pattern as collaborative editing.** The collaborative editing of the multi-user branch already orders batches on the server, rejects those based on an old version, and lets the editor adapt them. Sync v2 applies this pattern to saved changes.