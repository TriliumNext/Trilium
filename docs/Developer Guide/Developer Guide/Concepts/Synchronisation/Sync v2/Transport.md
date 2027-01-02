# Transport
Sync v2 keeps a WebSocket open between a device and its relay. The relay sends each accepted change to the other devices as soon as it is accepted, so changes arrive within a second instead of at the next run of a timer.

## WebSocket

*   The device pushes changes over the WebSocket, and gets an acceptance with the sequence number, or a rejection with the current heads. If the change names a register that the device has no right to, the answer holds no heads.
*   A push can hold several changes, and the device can send the next push before the answer to the last one. The relay handles them in order, and answers each change by itself. See _Changes while offline_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   The relay sends accepted changes in full, not only a notice. They are encrypted, and mostly small.
*   A device that connects names its cursor, which is the ID of the log and the last sequence number it applied, and receives the changes after it.
*   A push holds at most 100 changes and 1 MB, and a larger change is pushed by itself. The relay divides the stream into parts in the same way.
*   A device pushes a few seconds after the last local change, not at every keystroke.

### The cursor

Only the stream of changes moves the cursor of a device, never the acceptance of a push. The relay sends the stream in order, and a device moves its cursor in the same transaction as the change it applies.

An acceptance can arrive before an earlier change. With the [HTTP fallback](#http-fallback), the reply that accepts 342 can overtake the waiting request that brings 341. A device that moved its cursor to 342 and then lost its connection would never receive 341. It can't detect the gap either, as a missing number can also be a change in a scope that it doesn't receive.

The stream therefore also names the changes of the device itself, with only their sequence number and `clientChangeId`. The device moves its cursor past them without writing anything, so a newer local edit isn't overwritten. If the acceptance was lost, this entry confirms the change instead.

An accepted change therefore leaves the outbox in two steps:

1.  **The acceptance** marks the change as accepted, with its sequence number. The change isn't sent again, and counts as synchronized in the interface. A later edit uses this number as its base.
2.  **The stream** names the change. The device checks it against its copy in the outbox, as described in <a class="reference-link" href="Checks.md">Checks</a>. In one transaction, it then records the new heads, updates both hashes, moves its cursor and removes the change from the outbox.

The heads and the hashes therefore always match the cursor.

### Deliveries of the stream

The relay sends the stream in parts. Each part names its range, `from` and `to`, and holds all changes in this range that the device can receive. A part can be empty: the changes in its range then belong to scopes that the device doesn't hold. A part also names the `end` of the log at that moment. If it is later than `to`, more parts follow, as a long stream is split.

*   **If `from` is later than the cursor**, a part is missing. The device doesn't apply this one, and asks for the stream from its cursor.
*   **Otherwise**, the device applies the part and moves its cursor to `to`, in one transaction. If `to` isn't later than the cursor, the part was already applied, and is ignored.
*   **A write isn't applied if the device has the same or a later head for its register.** A part that overlaps an earlier one, such as the reply to a repeated request, therefore never brings back an old value.

The range also moves the cursor of a device that holds only quiet scopes. Without it, this device would seem to be behind, and would stop the collection described in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.

The device tells the relay its cursor when it connects, together with its log hash (see <a class="reference-link" href="Checks.md">Checks</a>), and with each push. It sends no message only for its cursor, as the relay uses it just to clean up.

If the cursor doesn't fit the log of the relay, the relay was restored from a backup. A device also shows the number of its last connection, by which the relay notices a device that was restored or copied. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

### Retries

A connection can break after a push was sent and before its answer arrives. The device then doesn't know whether the relay received the push, accepted it or rejected it. It finds out as follows:

1.  It connects, and receives the stream from its cursor up to the last sequence number that the relay has at that moment. This is the `end` in the first part.
2.  Its own changes that the stream names were accepted. It checks them, and removes them from the outbox.
3.  If the stream brought a change that conflicts with one of the remaining changes, it resolves the conflict. The result is a new change with a new `clientChangeId`.
4.  It sends the remaining changes again, with the same `clientChangeId` and the same bytes.

The bytes must be the same, not only the values. Encrypting a value again gives another result, as the nonce is random. The device couldn't tell which of two copies the relay accepted, and its hashes, which are made from the encrypted values, would differ from those of the other devices. It therefore keeps the encrypted and signed change in the outbox when it first sends it.

The bytes belong to the `counter` of the change. If the relay refuses a change because of its `counter`, the device gives it a new one, which is part of what is signed. It then encrypts and signs the change again. Two copies with the same `counter` therefore always have the same bytes.

A push that was sent over the old connection can still arrive during these steps, and a proxy can repeat a request. This can't apply a change twice:

*   **The relay recognizes a change that it accepted**, by its `deviceId` and `clientChangeId`. It answers with the sequence number of the first time, and does nothing else. It checks this before the base, as the change itself has moved the heads, and would otherwise look like a conflict.
*   **A copy that the relay no longer recognizes is rejected.** Its `counter` isn't higher than the last one that the relay accepted from the device. The device already has its answer, and ignores a second one.
*   **A replaced change can't be accepted later.** The device replaces a sent change only if the relay rejected it, or if the stream shows that its base is old. Heads and last reads only grow, so a base that is old stays old. A change that was rejected only because it [overtook another one](#changes-that-overtake-each-other) isn't replaced.
*   **A change with missing chunks can't be accepted later.** The device gives the content new chunks after this answer. If the relay then accepted an older copy, whose chunks have arrived in the meantime, the device would hold another value than all others. The relay therefore treats the `counter` of the change as used. Each answer also names the `counter` of its copy, and the device ignores an answer to an earlier one, unless it says that the change was accepted.

A change that was rejected isn't remembered by the relay. If the rejection was lost, the relay checks the change again, with the same result.

The exception is a change that was refused because the user doesn't have the right to make it, as this right can come back. The relay remembers its `clientChangeId`, and refuses each copy, until it accepts a change of the device with a higher `counter`. From then on, the `counter` prevents it. See _Changes that aren't allowed_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.

The relay remembers the `clientChangeId` of an accepted change until the cursor of its device has passed the change. From then on, the device knows that it was accepted, and never sends it again.

### Changes that overtake each other

With the HTTP fallback, two pushes can arrive in the wrong order. What happens depends on whether the second one builds on the first:

*   **It doesn't.** The relay accepts the second, and refuses the first because of its lower `counter`. The device gives the first a new `counter`, signs it again, and sends it with the same `clientChangeId`.
*   **It does.** The relay rejects the second, as its base names a change that the relay doesn't have yet. The device sees that no other device wrote or read anything in between, and sends the second again after the first was accepted, with the same `clientChangeId`.

Neither is a conflict, so nothing is merged and the user isn't told. The second change must not be replaced by a new one: a copy of it that is still on its way could still be accepted after the first. The stream would then name a change that the device no longer has, and the new change would conflict with the device's own edit.

### When a device is up to date

A device is **up to date** when it is connected, and has applied the stream of each of its scopes up to the point that the relay marked when it connected. This replaces the converged sync of v1. Changes that still wait in its own outbox don't matter, as the database already holds them.

The device emits `SYNC_CONVERGED` at this moment, once for each connection. Before it:

| What waits | Why |
| --- | --- |
| The consistency checks and their repairs | Each position of the log is a valid state, but the scopes of a device can be at different positions. A note can then seem to lack its parent. This replaces `syncIncomplete`. |
| The reminders of the notes that the stream changed | A later change can hold the dismissal, or a new date. See _Reminders while changes wait_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. |
| Erasures | See _Who erases_ in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>. |

*   **The device records in its database that it is behind**, in the same transaction as the first part of the stream that doesn't reach the mark, and the notes whose reminders wait. If the app is closed in between, both still hold at the next start, also without a connection.
*   **A snapshot, a conversion and a restore of the relay** count as being behind until they are complete.
*   **Once it is up to date, a device stays so while it is connected.** Each change that arrives is complete by itself.

### Not the WebSocket of the interface

Trilium already has a WebSocket, but it connects the backend to its own interface: `MessagingProvider` sends entity changes from core to the client. It exists only on the server (`WebSocketMessagingProvider`), and is replaced by IPC on the desktop (`IpcMessagingProvider`) and by `postMessage` in the standalone version (`WorkerMessagingProvider`). Its connections are authenticated by the session cookie and the CSRF token of a page.

The connection of Sync v2 differs in each respect:

|  | WebSocket of the interface | WebSocket of Sync v2 |
| --- | --- | --- |
| Ends | The backend and its own interface | A replica and its relay |
| Who connects | The interface, to the server | Core, to the relay |
| Authentication | Session cookie and CSRF token | Challenge signed with the device key |
| On the desktop and in the standalone version | Not a WebSocket | A WebSocket from the main process or the worker |
| Messages | Entity changes for Froca, reload requests | Changes, acceptances, rejections, cursors |

Sync v2 therefore doesn't reuse it. It adds:

*   **A connection to the relay in core**, behind a provider with a twin for each platform, like the other providers of core: the `WebSocket` of the browser in the standalone worker and the mobile app, and a client in Node for the server and the desktop that can go through the sync proxy.
*   **A separate endpoint on a server that is a relay**, on the same HTTP server, with its own path and its own authentication. `WebSocketMessagingProvider` creates its `WebSocketServer` with the HTTP server and no path, so it takes every upgrade request. Both servers must therefore use `noServer` and receive upgrades routed by path.
*   **The protocol library doesn't know the transport.** It handles messages, and each host passes them over its sockets: `ws` in `apps/server`, the WebSockets of the Durable Object on Cloudflare.

The browser interface of a server in trusted mode keeps its WebSocket as it is: the server is a replica, and its interface doesn't synchronize.

## HTTP fallback

The same messages also work over HTTP: a push is a request, and the device waits for new changes with a request that the relay answers when a change arrives, or after about 30 seconds. The fallback goes through `request.ts`, which already handles the sync proxy, the `net` module of Electron and `NativeHttpHandler` in the mobile app.

A device uses the fallback only when the WebSocket can't connect.

### Why a fallback

v1 only needs plain HTTP requests, so a setup that synchronizes today must keep working. A WebSocket fails where those requests work:

*   **The mobile app and a server on the local network.** The app runs at `https://localhost`, so its WebView refuses a `ws://` connection to a server without TLS, such as `http://192.168.1.10:8080`, as mixed content. v1 avoids this with `NativeHttpHandler`, which sends requests through the native networking of the app. A native WebSocket plugin could cover this case too.
*   **The sync proxy.** A user can set a proxy for synchronization (`syncProxy`). The `WebSocket` of a browser or a WebView can't be pointed at a proxy, and in Node, a client must be built to use one.
*   **Reverse proxies that don't forward upgrades.** nginx, for example, forwards a WebSocket only with `proxy_set_header Upgrade` and `Connection`, which a setup for v1 doesn't need.
*   **Networks that block upgrades**, such as some company or hotel networks.

On the Cloudflare relay, the fallback costs more than the WebSocket, as every waiting request is billed and keeps the Durable Object awake. It is therefore only the fallback.

## Large changes

Most changes write a few registers. Some write thousands: the first upload of a document, an import, the protection of a subtree or a return to a backup. They don't go over the WebSocket:

1.  The device writes the signed change with its segments to a file, and uploads it over HTTP, as it does with a chunk.
2.  It pushes a message that names the file.
3.  The relay checks the change as usual, and accepts or rejects it as a whole. The segments stay in the file.
4.  In the stream, the other devices receive the name of the file, and download it.

A device does this for a change with more than 500 registers. What doesn't have to be accepted as a whole is split into several changes, such as the first upload, with at most 1,000 registers in each. One file can hold several changes. Segments that go to different scopes are in different files, so that a device downloads only what it can open.

On the Cloudflare relay, this is also what keeps a large change within the Free plan. See <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>.

## Blobs

A blob that takes up to 4 KB when it is compressed is inside the change, in the value of `content`, and arrives with it. Larger blobs don't travel over the WebSocket:

*   A device uploads a larger blob as one or more encrypted chunks, before the change that refers to them. The relay accepts the change only when all chunks of its segments are stored. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
*   The relay lets a device download a chunk if a current segment in one of its scopes names it. In the same way, a change can name a chunk only if its device uploaded it, or can download it. Otherwise, a person who holds one scope could keep the chunks of another one alive.
*   A device downloads these blobs when it needs them, or in the background for the subtrees it keeps offline, like the deferred blobs of v1.

### Small blobs

Most notes are short. In a real database with 37,809 blobs, 85% of them take at most 4 KB when they are compressed. If each were a chunk, it would cost a request to upload and another one to download, which takes much longer than sending its bytes.

*   **The limit is 4 KB.** A higher one would put a few more blobs inside their changes, but every device would also have to receive more data before it is up to date.
*   **The blob has at most 64 KB without compression**, however well it compresses, as a device holds the values of its outbox in memory.
*   **Every device receives all small blobs**, also those of notes that it doesn't keep offline. They can be read without a connection to the relay.
*   **A copy is sent again.** A revision or a copy of a note holds the small blob itself, as there is no chunk that both could name.
*   **The limit isn't part of the format.** Only the device that writes a value decides where the blob goes. The others accept a blob of any size in a value, so a later version can change the limit.

### Why a large blob comes first

An accepted change is sent to the other devices at once. If it could arrive before its blob, a device would hold a note whose content points at nothing, until the device that wrote it uploads the blob. That device can go to sleep or never return, and no other device has the content, so the relay can't repair it. v1 has this problem: its deferred downloads retry a blob that a desktop acting as the sync server hasn't received yet (`DEFERRED_BLOB_RETRY_DELAY`).

Accepting a change only when its blobs are stored makes availability part of acceptance: the content of every accepted change can be downloaded.

*   **Uploads can be retried.** The device chooses the ID and the key of a chunk once, and keeps them in the outbox as part of the value. A chunk can be uploaded again at any time, and an interrupted upload continues with the next chunk. An upload that fails is tried again by itself, each time after a longer wait, without closing the WebSocket.
*   **A chunk without a change is harmless.** A device can upload a chunk and then crash, or have its change rejected and merge into another blob. No segment names that chunk, and the relay deletes it after a grace period of 24 hours. The period starts with the upload, or when the last segment that named the chunk was dropped. Without it, the relay could delete a chunk just before the change that needs it arrives, the race that `requeueEntityChange()` describes in v1.
*   **A chunk can be gone when it is named again.** A device that was offline can save a revision of a content that another device replaced in the meantime, and whose chunks the relay deleted. The relay rejects the change and names the missing chunks. The device uploads its local copy of the blob as new chunks, and pushes the change again.
*   **A download can come too late.** If a content was replaced before a device downloaded it, its chunks can be gone. The change that replaced it is then already on its way to the device, which downloads the new content instead.
*   **Merges follow the same order.** A merged content is uploaded as a new blob before the merged change is pushed.
*   **A merge needs the content of the other side.** The device downloads it first, and the conflict waits in the outbox until then, without holding up other changes. If that content is replaced in the meantime, the device merges with the newer one.

Sending every content inside the change, like the small ones, would avoid the order, but large files don't fit the size limit of a WebSocket message, and a Durable Object would hold them in memory. Sending the change first leads to the problem above.

A change that refers to a large file therefore waits until the upload finishes, and later changes to the same registers wait with it. Changes that build on it wait too. All others are pushed meanwhile, as an upload runs beside the WebSocket. The first upload of a document is the only exception, described in <a class="reference-link" href="Setting%20up%20a%20document.md">Setting up a document</a>.

### Requests

A device uploads a chunk with `PUT`, and downloads it with `GET`, at the path `chunks/<chunkId>` of the relay. It signs each request with its device key, including the method, the ID and the hash of the body. The format is in <a class="reference-link" href="Wire%20format.md">Wire format</a>.

*   **There is no session and no token**, so a request doesn't depend on the WebSocket, and somebody on the way can't replace a chunk.
*   **A request that is sent again does no harm.** An upload changes nothing once the chunk is stored, and a download returns encrypted bytes that the eavesdropper has already seen. The relay refuses it once the device is revoked.
*   **A device sends up to six uploads at once.** Most chunks are small, so their time is mostly the wait for an answer.
*   **The relay refuses to replace a chunk.** A device that uploads it again after an update can send other bytes, as another version can compress them in another way. It takes the refusal as a success: the ID is random, so the chunk that the relay has is the same one.
*   **The relay doesn't tell more than it has to.** It answers in the same way whether a chunk doesn't exist or the device can't read it.

## The mobile app

A suspended app loses its WebSocket. It connects again when it resumes, which costs one request. It doesn't receive changes while it is suspended.

## Live layer

A second channel, not stored, is planned for presence ("open on your phone") and for collaborative editing. The collaborative editing of the multi-user branch already orders batches of operations without reading them, so it can run over a blind relay, with access checked by scope.