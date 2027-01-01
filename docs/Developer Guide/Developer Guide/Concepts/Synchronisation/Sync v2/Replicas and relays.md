# Replicas and relays
The current sync server has two jobs: it is a web application, and it is the hub of synchronization. Sync v2 separates them into two roles.

*   A **replica** is a full Trilium. It holds the keys of its scopes, reads and shows the notes, merges conflicts and writes changes. Desktop apps, the mobile app, the standalone version and a server with its web interface are replicas.
*   A **relay** orders the changes, stores them, sends them to the other devices and stores blobs. In blind mode it sees only encrypted data.

The same relay protocol has several hosts:

*   `apps/server`, where a server is a relay and a replica in one process. It is the relay of its own document only, like the sync server of v1.
*   The <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>, on Durable Objects and R2, the relay of many documents.
*   A desktop app that is the relay for the devices of a local network.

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