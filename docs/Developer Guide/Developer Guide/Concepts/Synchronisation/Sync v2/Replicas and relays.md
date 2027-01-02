# Replicas and relays
The current sync server has two jobs: it is a web application, and it is the hub of synchronization. Sync v2 separates them into two roles.

*   A **replica** is a full Trilium. It holds the keys of its scopes, reads and shows the notes, merges conflicts and writes changes. Desktop apps, the mobile app, the standalone version and a server with its web interface are replicas.
*   A **relay** orders the changes, stores them, sends them to the other devices and stores blobs. In blind mode it sees only encrypted data.

The same relay protocol has several hosts:

*   `apps/server`, where a server is a relay and a replica in one process. It is the relay of its own document only, like the sync server of v1.
*   The <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>, on Durable Objects and R2, the relay of many documents.
*   A desktop app that is the relay for the devices of a local network.

## The log

Each document has one **log**, kept by its relay. Accepting a change adds it to the end of the log and gives it the next sequence number. Its position never changes afterwards.

*   **All scopes share the log and its numbers.** A device receives only the changes of its scopes, so missing numbers are normal for it. The [log hash](Checks.md) is computed for each scope.
*   **It isn't a full history.** Compaction drops values that were replaced, but the latest value of each register always stays. The log is therefore enough to build the current state. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.
*   **A replica doesn't keep the log.** It keeps its database, the head of each register, its cursor, its log hashes of the last 90 days, and an outbox with the changes that aren't accepted yet, or that the stream hasn't confirmed.
*   **It has an ID**, which changes when the relay is restored from a backup. A number alone wouldn't tell whether it was given before or after the restore. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

A relay of many documents has a separate log for each of them.

## Storage

The protocol library keeps its data in the SQLite database of its host, through a small interface. A server uses the same database for its relay and its replica. The tables of the Cloudflare relay are different, as each row written counts there. See <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>.

| Table | What it holds |
| --- | --- |
| `sync2_replica` | One row: the cursor, the last counter, the state hash, the state to compare after the pairing, and how far a snapshot is loaded |
| `sync2_registers` | The last accepted write of each register: its number, its author, its value, its name, and the time and version that were encrypted with it |
| `sync2_outbox`, `sync2_outbox_registers`, `sync2_outbox_sealed` | The changes that wait: their status, their writes with the base values, and their encrypted bytes |
| `sync2_contents`, `sync2_pending_chunks` | The chunks of the larger blobs, and those that aren't uploaded yet |
| `sync2_devices` | The signed list of devices, which a relay and a replica share |
| `sync2_relay_log`, `sync2_relay_changes`, `sync2_relay_counters` | The ID of the log, its changes as they were received, and the last counter of each device |
| `sync2_relay_registers` | The head, the last reads and the chunks of each register |
| `sync2_relay_chunks`, `sync2_relay_snapshots` | Who uploaded a chunk and how many registers and snapshots name it, and the current snapshots. The bytes of the chunks are files. |

*   **Each step is one transaction**, and a part of the transaction of the host if there is one. An edit therefore enters the outbox together with the note, or not at all.
*   **The names are stored**, as nobody can find the entity of a register from its key.

### After a power loss

Trilium's database doesn't wait for the disk after each transaction. A power loss can therefore undo the last ones, but never one in between. Sync v2 waits for the disk at only three moments:

*   **A device, before it sends a change.** Otherwise, it could forget the change, and use its counter again for something else.
*   **A relay, before it answers that it accepted a change.** The device then relies on the relay. The chunks that the change names must be on the disk too.
*   **A relay, before it deletes the files of unused chunks.** Otherwise, its table could name a chunk again whose file is gone. The relay would not store another upload of it, and would accept a change whose content nobody can download.

Everything else repairs itself. A device that lost its cursor reads the same part of the stream again, one that forgot an upload repeats it, and a relay that forgot a chunk asks for it. Waiting after every transaction made the first upload of a part of a real database take 38 s instead of 17 s, and would also slow down every save of a note.

## Trust modes

A relay works in one of two modes. Both speak the same protocol.

|  | Trusted mode | Blind mode |
| --- | --- | --- |
| Host | A server that is also a replica | Cloudflare, a hosted service |
| Who can read notes | The server, admins, and members for what they can see | Only devices that hold the key of a scope |
| Who checks writes | The server, for each note and attribute | The relay, only for each scope |
| Who runs code | The server and the devices | Only the devices |
| Protects against | Other members | Also a compromised server, host, backup or provider |

### Trusted mode

The relay is also a replica, so it can read every change. It checks writes with the rules of the server, such as those of <a class="reference-link" href="Multiple%20users.md">Multiple users</a>, and sends each device only what its user can see. Server features that need to read notes keep working: backend scripts, reminders, published notes, ETAPI, MCP, AI, search and OCR.

### Blind mode

The relay can't read anything. It checks the signature of a device and whether the device may write to a scope, and it orders and forwards the changes. This mode is for the devices of one person on a relay run by somebody else, or for coarse sharing by scope.

## Private subtrees

A subtree can be **private** in both modes: its content is encrypted with the key of its scope, so a trusted server stores and forwards it without reading it. Inside it, the features that protected notes lack today aren't available either: server search, scripts, publishing and collaborative editing. In blind mode, the whole document is private.

Private subtrees replace protected notes, whose key is shared by all users of a server. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

## Why it works this way

*   **A self-hosted server is trusted by definition.** Its operator is the user or their admin, so encryption from end to end protects the machine, not the people. Most server features need to read notes, and a blind server would lose them.
*   **A relay run by somebody else must be blind.** There, the operator is a third party.
*   **One protocol for both.** A device doesn't need to know which mode its relay uses, and a document can move between hosts.