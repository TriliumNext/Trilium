# Cloudflare relay
The Cloudflare relay is a blind relay on Cloudflare Workers, Durable Objects and R2. With it, the devices of a person synchronize without a server of their own.

## Parts

*   **Worker.** It checks the signature of a device, routes a document to its Durable Object, and creates the signed URLs for R2.
*   **One Durable Object for each document.** It handles one request at a time, so accepting a whole change is atomic. Its SQLite database holds the tables below. WebSockets use the Hibernation API.
*   **R2.** It holds blobs as `docs/<documentId>/<chunkId>`, with a random chunk ID and at most 4 MB for each chunk, and the snapshots for new devices.

```mermaid
flowchart LR
    devices["Devices"] -->|"WebSocket"| worker["Worker"]
    worker --> dobj["Durable Object<br>of the document"]
    devices -->|"signed URLs"| r2[("R2<br>blobs, snapshots")]
    dobj --> sqlite[("SQLite<br>changes, heads, devices")]
```

## Tables

| Table | Columns |
| --- | --- |
| `logs` | `logId`, `previousLogId`, `start` (the sequence number at which it follows the previous one), `createdAt`. The last one is the current log. |
| `changes` | `seq`, `deviceId`, `clientChangeId`, `signedPart`, `signature`, with a unique index on `deviceId` and `clientChangeId` to recognize a change that is sent again. Kept until all active devices that receive it have passed it, and as long as one of its segments is stored. |
| `change_keys` | `seq`, `index`, `scopeId`, `generation`, `encryptedKey`. A move to another scope adds rows. |
| `segments` | `seq`, `registerKey`, `changeKey` (the index in `change_keys`), `nonce`, `ciphertext`. A row is deleted when a later write replaces it. |
| `heads` | `registerKey`, `seq`, `lastRead`, `lastReadDevice` (the last accepted change that read the register, and its device), `lastReadOther` (the last one by any other device) |
| `scope_log` | `scopeId`, `seq`, `logHash`, kept until all active devices have passed it |
| `entity_scopes` | `entityHandle`, `scopeId` |
| `scope_keys` | `scopeId`, `generation`, `deviceId`, `encryptedKey`, and the previous generation encrypted with this one |
| `devices` | `deviceId`, `signingKey`, `encryptionKey`, `revoked`, `lastSeen` (for the lease of 90 days), `connection` and `connectionSecret` (the number and the random value of the last connection), `confirmed`, `counter` (of its last accepted change), `copiedFrom` (the device that it was restored or copied from) |
| `erased` | `entityHandle`, `seq`, the markers of erased entities until they are collected |
| `state` | `horizon`, the highest sequence number whose markers were collected |
| `device_scopes` | `deviceId`, `scopeId`, `canWrite`, `cursor` |
| `chunks` | `chunkId`, `size`, `deviceId` (the device that uploaded it), `unusedSince`, for the grace period of 24 hours |
| `chunk_refs` | `chunkId`, `seq`, `registerKey`: the segments that name the chunk. A row is deleted with its segment. |

## Cost

A Durable Object with WebSockets is billed as follows, according to the [pricing of Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) in January 2027:

*   A connection costs one request.
*   Twenty incoming messages cost one request. Outgoing messages and protocol pings are free.
*   An object that is idle and can hibernate isn't billed for its duration, even with open WebSockets. Only the time spent handling a message counts, at 128 MB.
*   The Free plan includes 100,000 requests and 13,000 GB-s a day.

For a person with three devices, about 100 connections and 600 pushes a day cost about 130 requests and 4 GB-s a day, well within the Free plan. On a hosted service, storage costs the most, not requests or duration.

## Rules that keep it cheap

*   **Accept WebSockets with `ctx.acceptWebSocket()`, never `ws.accept()`.** With `ws.accept()`, the object is billed for the whole time a WebSocket is open: one device connected all day costs about 10,800 GB-s, almost the whole daily Free plan.
*   **No `setInterval` or other timer in the object**, as it keeps the object awake. Use an alarm instead.
*   **No state for each connection in memory**, which hibernation discards. Keep the device and its cursor with `serializeAttachment()`, and the rest in SQLite.
*   **Heartbeats through `setWebSocketAutoResponse()`**, which answers without waking the object. Never a ping as a message of the client.
*   **Nothing large over the WebSocket.** Blobs and snapshots go through signed URLs of R2.
*   **Devices push in batches**, a few seconds after the last change.

Long polling costs more on Cloudflare: every poll is a request, and a waiting request keeps the object awake.

## Deployment

The relay is deployed to the Cloudflare account of the user from a template, at no cost to the project. As the content is encrypted from end to end, a service hosted by the project is possible too.

## License

The relay is under FSL-1.1-ALv2, not the AGPL of Trilium: anybody can deploy it for their own use, but nobody can offer it to others as a competing service. Each version becomes Apache-2.0 two years after its release. Contributions need a contributor agreement. See _Licensing_ in <a class="reference-link" href="Development%20plan.md">Development plan</a>.

## Trilium without a server

The standalone version, served from Cloudflare Pages and synchronizing with this relay, gives access from any browser, without a server, encrypted from end to end.

## Limits to check

Before the relay is built, check the current limits: the storage of a Durable Object, the size of a WebSocket message, the CPU time of a request and the quotas of the Free plan.