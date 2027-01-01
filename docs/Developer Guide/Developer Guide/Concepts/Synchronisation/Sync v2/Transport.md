# Transport
Sync v2 keeps a WebSocket open between a device and its relay. The relay sends each accepted change to the other devices as soon as it is accepted, so changes arrive within a second instead of at the next run of a timer.

## WebSocket

*   The device pushes changes over the WebSocket, and gets an acceptance with the sequence number, or a rejection with the current heads.
*   A push can hold several changes, and the device can send the next push before the answer to the last one. The relay handles them in order, and answers each change by itself. See _Changes while offline_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   The relay sends accepted changes in full, not only a notice. They are small and encrypted.
*   A device that connects names its cursor, the last sequence number it applied, and receives the changes after it.
*   A device pushes a few seconds after the last local change, not at every keystroke.

### The cursor

Only the stream of changes moves the cursor of a device, never the acceptance of a push. The relay sends the stream in order, and a device moves its cursor in the same transaction as the change it applies.

An acceptance can arrive before an earlier change. With the [HTTP fallback](#http-fallback), the reply that accepts 342 can overtake the waiting request that brings 341. A device that moved its cursor to 342 and then lost its connection would never receive 341. It can't detect the gap either, as a missing number can also be a change in a scope that it doesn't receive.

The stream therefore also names the changes of the device itself, with only their sequence number and `clientChangeId`. The device moves its cursor past them without writing anything, so a newer local edit isn't overwritten. If the acceptance was lost, this entry confirms the change instead.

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

## Blobs

Blobs don't travel over the WebSocket.

*   A device uploads a blob before the change that refers to it. The relay accepts the change only when all of its `blobRefs` are stored.
*   Large files are split into chunks at boundaries that depend on the content, so that a new revision stores only the chunks that changed, and an interrupted upload continues.
*   A device downloads blobs when it needs them, or in the background for the subtrees it keeps offline, like the deferred blobs of v1.

### Why the blob comes first

An accepted change is sent to the other devices at once. If it could arrive before its blob, a device would hold a note whose content points at nothing, until the device that wrote it uploads the blob. That device can go to sleep or never return, and no other device has the content, so the relay can't repair it. v1 has this problem: its deferred downloads retry a blob that a desktop acting as the sync server hasn't received yet (`DEFERRED_BLOB_RETRY_DELAY`).

Accepting a change only when its blobs are stored makes availability part of acceptance: the content of every accepted change can be downloaded.

*   **Uploads can be retried.** A blob ID is computed from the content, so uploading a blob twice changes nothing, and an interrupted upload continues.
*   **A blob without a change is harmless.** A device can upload a blob and then crash, or have its change rejected and merge into another blob. Nothing refers to that blob, and the relay deletes it after a grace period of 24 hours from its upload. Without the grace period, the relay could delete a blob just before the change that needs it arrives, the race that `requeueEntityChange()` describes in v1.
*   **Merges follow the same order.** A merged content is uploaded as a new blob before the merged change is pushed.

Sending the content inside the change would avoid the order, but large files don't fit the size limit of a WebSocket message, and a Durable Object would hold them in memory. Sending the change first leads to the problem above.

A change that refers to a large file therefore waits until the upload finishes, and later changes to the same registers wait with it. Changes to other registers are pushed meanwhile. The first upload of a document is the only exception, described in <a class="reference-link" href="Setting%20up%20a%20document.md">Setting up a document</a>.

## The mobile app

A suspended app loses its WebSocket. It connects again when it resumes, which costs one request. It doesn't receive changes while it is suspended.

## Live layer

A second channel, not stored, is planned for presence ("open on your phone") and for collaborative editing. The collaborative editing of the multi-user branch already orders batches of operations without reading them, so it can run over a blind relay, with access checked by scope.