# Cloudflare relay
The Cloudflare relay is a blind relay on Cloudflare Workers, Durable Objects and R2. With it, the devices of a person synchronize without a server of their own.

## Parts

*   **Worker.** It checks the signature of a device, routes a document to its Durable Object, and creates the signed URLs for R2.
*   **One Durable Object for each document.** It handles one request at a time, so accepting a whole change is atomic. Its SQLite database holds the tables below. WebSockets use the Hibernation API.
*   **R2.** It holds the larger blobs as `docs/<documentId>/<chunkId>`, with a random chunk ID and at most 4 MB for each chunk, and the snapshots for new devices. Blobs that take up to 4 KB when they are compressed are in the segments of their changes.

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
| `change_keys` | `seq`, `index`, `scopeId`, `generation`, `ephemeralKey`, `encryptedKey`. A move to another scope adds rows. |
| `segments` | `seq`, `registerKey`, `changeKey` (the index in `change_keys`), `nonce`, `ciphertext`. A row is deleted when a later write replaces it. |
| `heads` | `registerKey`, which starts with the handle of its entity, `seq`, `lastRead`, `lastReadDevice` (the last accepted change that read the register, and its device), `lastReadOther` (the last one by any other device) |
| `head_pages` | `prefix` (the first byte of the second part of the register keys, the entity), `page`: the same data as in `heads` for all registers of a file, with the place of each segment in it, the scopes of its entity and the chunks that it names. A row in another table replaces an entry of a page. |
| `scope_log` | `scopeId`, `seq`, `logHash`, kept until all active devices have passed it |
| `entity_scopes` | `entityHandle`, `scopeId` |
| `scope_generations` | `scopeId`, `generation`, `publicKey`, `previousKey` (the private half of the previous generation, encrypted with this one), `signature` (by the owner key) |
| `scope_keys` | `scopeId`, `generation`, `deviceId`, `encryptedKey` (the private half, encrypted for the device) |
| `owner_keys` | `publicKey`, `passwordCopy` and `recoveryCopy` (the private half, encrypted twice), `recoveryKeys` (the public halves), `signature` (by the previous owner key). The last one is the current key. |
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
*   The Free plan includes 100,000 requests, 13,000 GB-s and 100,000 rows written a day. Deleting a row counts as a write.

For a person with three devices, about 100 connections and 600 pushes a day cost about 130 requests and 4 GB-s a day, well within the Free plan. On a hosted service, storage costs the most, not requests or duration.

### Rows written

Of these limits, the rows are the first that a document can reach. The numbers below are estimates:

| What | Rows written |
| --- | --- |
| An ordinary change, with the last reads, the cursors and its later deletion | About 20 |
| 600 changes on one day | About 12,000 |
| The first upload of 12,000 entities with 48,000 registers, if each register had its own rows | More than 100,000 |
| The same first upload from files | About 1,000 |

Going over the limit stops more than the writes: until midnight UTC, no Durable Object of the account can start, so the devices can't even receive changes. The relay therefore does two things:

*   **It doesn't store a large change row by row.** The segments stay in the file in R2. The heads, the scopes and the names of the chunks go into 256 pages, one for each first byte of the entity in a register key, so a file with any number of registers writes at most 256 rows for them. The chunks of such a file get no rows either: the relay looks in R2 whether one is stored. To look up a head, the relay reads one row of `heads` and one page.
*   **It counts the rows it writes**, and refuses pushes before it reaches the limit, with the time at which it accepts them again. The devices keep their changes in the outbox, still receive what was accepted before, and tell the user. As the limit applies to the account, other Durable Objects of the user count too, which the relay can't see.

From time to time, the relay writes the current segments of its rows and files into new files. It deletes the old files once all active devices have passed the changes in them. A new device starts from a snapshot that another device made, and reads these files only if there is none. See _A new device_ in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.

## Rules that keep it cheap

*   **Accept WebSockets with `ctx.acceptWebSocket()`, never `ws.accept()`.** With `ws.accept()`, the object is billed for the whole time a WebSocket is open: one device connected all day costs about 10,800 GB-s, almost the whole daily Free plan.
*   **No `setInterval` or other timer in the object**, as it keeps the object awake. Use an alarm instead.
*   **No state for each connection in memory**, which hibernation discards. Keep the device and its cursor with `serializeAttachment()`, and the rest in SQLite.
*   **Heartbeats through `setWebSocketAutoResponse()`**, which answers without waking the object. Never a ping as a message of the client.
*   **Nothing large over the WebSocket.** Larger blobs and snapshots go through signed URLs of R2.
*   **Devices push in batches**, a few seconds after the last change.

Long polling costs more on Cloudflare: every poll is a request, and a waiting request keeps the object awake.

## Deployment

The relay is deployed to the Cloudflare account of the user from a template, at no cost to the project. As the content is encrypted from end to end, a service hosted by the project is possible too.

## License

The relay is under FSL-1.1-ALv2, not the AGPL of Trilium: anybody can deploy it for their own use, but nobody can offer it to others as a competing service. Each version becomes Apache-2.0 two years after its release. Contributions need a contributor agreement. See _Licensing_ in <a class="reference-link" href="Development%20plan.md">Development plan</a>.

## Trilium without a server

The standalone version, served from Cloudflare Pages and synchronizing with this relay, gives access from any browser, without a server, encrypted from end to end.

## Limits to check

Before the relay is built, check the current limits, and measure the numbers of rows above: the storage of a Durable Object, the size of a WebSocket message, the CPU time of a request and the quotas of the Free plan.