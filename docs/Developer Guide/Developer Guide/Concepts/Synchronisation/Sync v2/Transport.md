# Transport
Sync v2 keeps a WebSocket open between a device and its relay. The relay sends each accepted change to the other devices as soon as it is accepted, so changes arrive within a second instead of at the next run of a timer.

## WebSocket

*   The device pushes changes over the WebSocket, and gets an acceptance with the sequence number, or a rejection with the current heads.
*   The relay sends accepted changes in full, not only a notice. They are small and encrypted.
*   A device that connects names its cursor, the last sequence number it applied, and receives the changes after it.
*   A device pushes a few seconds after the last local change, not at every keystroke.

## HTTP fallback

Some proxies don't pass WebSockets. The same messages therefore also work over HTTP: a push is a request, and the device waits for new changes with a request that the relay answers when a change arrives, or after about 30 seconds.

The HTTP fallback goes through `request.ts`, which already handles the proxy settings, the `net` module of Electron and `NativeHttpHandler` in the mobile app.

## Blobs

Blobs don't travel over the WebSocket.

*   A device uploads a blob before the change that refers to it. The relay accepts the change only when all of its `blobRefs` are stored.
*   Large files are split into chunks at boundaries that depend on the content, so that a new revision stores only the chunks that changed, and an interrupted upload continues.
*   A device downloads blobs when it needs them, or in the background for the subtrees it keeps offline, like the deferred blobs of v1.

## The mobile app

A suspended app loses its WebSocket. It connects again when it resumes, which costs one request. It doesn't receive changes while it is suspended.

## Live layer

A second channel, not stored, is planned for presence ("open on your phone") and for collaborative editing. The collaborative editing of the multi-user branch already orders batches of operations without reading them, so it can run over a blind relay, with access checked by scope.