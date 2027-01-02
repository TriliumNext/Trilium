# Synchronisation
Trilium synchronizes a document between devices: desktop apps, the mobile app and server installations. Each device keeps its own copy of the database. One installation is the sync server, and the other devices synchronize with it.

*   A device can change the document while it is offline. Its changes reach the other devices at their next synchronization.
*   Only the changes since the last synchronization travel.
*   When two devices change the same row, the later change wins. Trilium doesn't merge the two versions, and doesn't show a conflict.
*   The titles and the content of protected notes travel encrypted, as they are stored.

To see the requests a sync actually makes, record one with <a class="reference-link" href="Synchronisation/Tracing%20a%20sync.md">Tracing a sync</a>.

The code of a sync client, in TypeScript, Kotlin, Swift, Rust and Python, is in <a class="reference-link" href="Synchronisation/Sync%20client%20code.md">Sync client code</a>.

The successor of this protocol, which isn't built yet, is designed in <a class="reference-link" href="Synchronisation/Sync%20v2.md">Sync v2</a>.

## Sync architecture

```mermaid
graph TB
    Desktop1[Desktop 1<br/>Client]
    Desktop2[Desktop 2<br/>Client]

    subgraph SyncServer["Sync Server"]
        SyncService[Sync routes<br/>- Login<br/>- Push and pull<br/>- Content check]
        SyncDB[(Database<br/>entity_changes)]
    end

    Desktop1 -->|HTTP requests| SyncService
    Desktop2 -->|HTTP requests| SyncService
    SyncService --> SyncDB
```

*   A client sends every request, and the sync server only answers. The server never contacts its clients, so a client receives the changes of the other devices at its own next synchronization.
*   A server installation is usually the sync server. The built-in server of a desktop app can also be the sync server of another desktop app, as described in [Synchronization](https://docs.triliumnotes.org/user-guide/setup/synchronization) in the User Guide.
*   WebSocket doesn't connect the devices to each other. It connects a backend to its own windows, as described in [WebSocket updates](#websocket-updates).

## Core concepts

### Entity changes

Each change of a row in a synchronized table is recorded as an entity change, in the `entity_changes` table:

| Column | Description |
| --- | --- |
| `id` | The position of the change. SQLite numbers the rows, and a new change of a row gets a new `id`. |
| `entityName` | The table of the changed row: `notes`, `branches`, `attributes`, `revisions`, `attachments`, `blobs`, `options`, `etapi_tokens`, or one of the four tables of notifications. `note_reordering` records a new order of the children of a note. |
| `entityId` | The key of the changed row. For `note_reordering`, the ID of the parent note. |
| `hash` | A hash of the values of the row, which the [content check](#checking-the-content) compares. |
| `isErased` | `1` when the row was erased, that is, deleted for good. |
| `changeId` | 12 random letters and digits, new for each change. |
| `componentId` | The component of the interface that made the change, or `NA`. |
| `instanceId` | The instance of Trilium that made the change, or that sent it by sync. Each instance chooses a new ID when it starts. |
| `isSynced` | `1` when the change synchronizes. It is `0` only for the options that each device keeps for itself. |
| `utcDateChanged` | When the row changed, in UTC. |

Each row has a single entity change, because the pair of `entityName` and `entityId` is unique. When the row changes again, Trilium replaces its entity change, with a new `id`. The `recent_notes` table has no entity changes, and doesn't synchronize.

The entity class of a table lists the values that `hash` covers, in `hashedProperties`. Trilium writes each value after a `|`, and adds `|deleted` for a deleted row. `hash` is the first 10 characters of the Base64 SHA-1 of this text. Most tables leave their dates out of it. For a blob, `hash` is the whole Base64 SHA-1 of its `blobId`, its content and its text representation, as described in <a class="reference-link" href="Synchronisation/Content%20hashing.md">Content hashing</a>.

### Sync positions

Each device keeps two positions, as options that don't synchronize:

*   `lastSyncedPull` is the `id` of the last entity change of the sync server that the device pulled.
*   `lastSyncedPush` is the `id` of the last local entity change that the device pushed.

The sync protocol itself has a version, 42 in this version of Trilium. A client and its sync server must use the same version.

### Change tracking

Trilium writes an entity change in the same transaction as its row. `AbstractBeccaEntity.save()` calls `putEntityChange()`, in `packages/trilium-core/src/services/entity_changes.ts`. Code that writes a row with SQL directly must also write its entity change, or the row doesn't synchronize.

## Sync protocol

### A sync run

A client runs these steps in rounds, until the content check passes:

1.  `GET /api/setup/status`: the client checks that the sync server uses the same version of the sync protocol. If the server has no database yet, the client first sends it the identity of the document, with `POST /api/setup/sync-seed`.
2.  `POST /api/login/sync`: the client [logs in](#logging-in).
3.  `PUT /api/sync/update`: the client [pushes](#pushing-changes) its changes. Without changes to push, it sends no request.
4.  `GET /api/sync/changed`: the client [pulls](#pulling-changes) the changes of the server.
5.  `PUT /api/sync/update`: the client pushes again.
6.  `POST /api/sync/finished`.
7.  `GET /api/sync/check`: the [content check](#checking-the-content). The client skips it when nothing changed since the last check that passed.

A failed check starts another round. After the last round, the client sends `POST /api/sync/converged`, and then downloads the [deferred blobs](#pulling-changes).

The first sync downloads some of the deferred blobs earlier, before `POST /api/sync/converged`: the manifests and fonts of icon packs, and the `#appCss` notes. The page reads them only when it loads, and it loads as soon as the first sync ends.

The first sync of a new client made these requests:

```
GET  /api/setup/sync-seed
GET  /api/setup/status
POST /api/login/sync
GET  /api/sync/changed
GET  /api/sync/changed
POST /api/sync/finished
GET  /api/sync/check
POST /api/sync/converged
POST /api/sync/blob-sizes
GET  /api/sync/blobs/BGGWzT9mhxZhkqFcFLgY
```

The last request was repeated for each of the 16 deferred blobs. The client sent no push, because a new client has no changes of its own.

### Logging in

A client gets the document secret during its setup. With `GET /api/setup/sync-seed`, it sends the password of the sync server, and receives the options `documentId` and `documentSecret`. A sync server without a database gets them the other way, from the client, with `POST /api/setup/sync-seed`.

At each round, the client logs in with the secret:

```
POST /api/login/sync
{"timestamp":"2026-12-08 13:48:48.117Z","syncVersion":42,"hash":"keD4F56fDJH5STDNkRgn3PTvatVpyNjppYFQv4Jvqnk=","pullCursor":0}
```

The sync server answers:

```
{"instanceId":"3NDK34z0BJMQ","maxEntityChangeId":2287,"blobUploads":true}
```

*   `hash` is the HMAC-SHA256 of `timestamp`, with the document secret as the key, in Base64.
*   The login fails when `timestamp` is more than 5 minutes away from the clock of the sync server, or when `syncVersion` differs from its own.
*   `pullCursor` is the `lastSyncedPull` of the client. A cursor higher than the newest entity change of the sync server is a sign that its data directory was restored, moved or rolled back. The server then pauses the forwarding of notifications to the [notification channels](https://docs.triliumnotes.org/user-guide/concepts/notifications/channels), until the user confirms in the notification settings. After a confirmation, a cursor up to the confirmed one pauses nothing for 48 hours. For more information, see <a class="reference-link" href="Synchronisation/Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.
*   The answer sets the session cookie, which the client sends with the next requests. The sync routes accept only a session that this login created.
*   `instanceId` is the instance ID of the sync server. If it is the instance ID of the client, the client is configured to synchronize with itself, and the sync stops with an error.
*   `maxEntityChangeId` is the newest entity change of the sync server. If `lastSyncedPull` is higher, the client lowers it to this value. The client then misses the entity changes up to this value that it doesn't have yet. One of them can be the notification of the pause, which the server raises before it answers. The content check finds their sectors, and Trilium queues them again.
*   `blobUploads` is `true` when the server accepts the content of large blobs ahead of a push.

<a class="reference-link" href="Synchronisation/Sync%20client%20code/Logging%20in%20to%20a%20sync%20server.md">Logging in to a sync server</a> shows the setup and the login in five languages.

### Pushing changes

`PUT /api/sync/update` sends the entity changes that come after `lastSyncedPush`, up to 1,000 at a time. The body is a JSON object with `entities`, the records of the changes, and `instanceId`, the instance ID of the client. A record has the same form as in a pull.

*   A removal is sent without its row. A change whose row no longer exists isn't sent.
*   On the sync server, each pushed change gets an `id` of its own.
*   The client leaves out the changes that it pulled from the sync server: their `instanceId` is the instance ID of the server.
*   A body longer than 1,000,000 UTF-16 code units is sent in [pages](#pushing-in-pages), with the headers `pageCount`, `pageIndex` and `requestId`. Every request of the client has these headers.
*   If `blobUploads` was `true`, a device without a limit on the size of its blobs [uploads its blobs](#uploading-a-blob) larger than 32 KiB first. It uses `PUT /api/sync/blobs/:blobId`, and the push names the upload instead of carrying the content.
*   The sync server applies the changes of a push in one transaction, and answers `204 No Content`.

The code of a push is in <a class="reference-link" href="Synchronisation/Sync%20client%20code/Pushing%20changes%20to%20a%20sync%20server.md">Pushing changes to a sync server</a>.

#### Pushing in pages

Trilium cuts the JSON text of a request into pages of 1,000,000 UTF-16 code units, and sends each page as a request of its own, in UTF-8. The pages share one `requestId`, `pageCount` is their number, and `pageIndex` counts from 0. A page of several has the type `text/plain`, and a request in one page `application/json`. The sync server answers `204 No Content` to each page of a push. It decodes each page on its own, and adds it to the text of the pages that came before. At the last page, it parses the text, and applies the push. It drops a push whose next page doesn't come within 20 minutes.

*   Each page must contain whole characters. A character outside the Basic Multilingual Plane, such as 🎉, takes two UTF-16 code units, and UTF-8 can't encode one of them alone. If a cut falls between them, the character is lost: Node.js, for example, sends each half as U+FFFD. The sync server stores the row with the replacement characters, and keeps the hash that the client computed, so the content check doesn't find the change. To keep such a character whole, move the cut before it, or write it as JSON escapes, such as `\ud83c\udf89` for 🎉, before cutting the text.
*   Send the pages in order, each after the answer to the one before. A page that is sent twice is added twice, which can change a value of the push without an error. If a page fails, send the push again from page 0, with a new `requestId`.

This push was cut into two short pages to show the form. The cut fell between the two code units of 🎉, so it moved before 🎉:

```
PUT /api/sync/update
Content-Type: text/plain
pageCount: 2
pageIndex: 0
requestId: Z0lBypTUd6

{"entities":[{"entityChange":{"entityName":"notifications","entityId":"xnAjcmf1wAiG0mxevac59","hash":"ybdS0ajk/7","isErased":0,"changeId":"p0TeCrHoBs91","componentId":"NA","instanceId":"WireExample1","isSynced":1,"utcDateChanged":"2026-12-08 15:41:44.061Z"},"entity":{"notificationId":"xnAjcmf1wAiG0mxevac59","id":"myapp:export","raisedAt":"2026-12-08 15:41:44.061Z","tag":null,"noteId":null,"category":"general","type":"standard","attentionLevel":"low","isSensitive":0,"producer":"myapp","content":"{\"v\":1,\"title\":\"
```

```
PUT /api/sync/update
Content-Type: text/plain
pageCount: 2
pageIndex: 1
requestId: Z0lBypTUd6

🎉 The export finished\"}","utcDateCreated":"2026-12-08 15:41:44.061Z","utcDateModified":"2026-12-08 15:41:44.061Z"}}],"instanceId":"WireExample1"}
```

The sync server stored the title `🎉 The export finished`.

#### Uploading a blob

A device that uploads blobs sends the content of each blob larger than 32 KiB before the push, with `PUT /api/sync/blobs/:blobId`. The body is the content as bytes, with text in UTF-8, sent as `application/octet-stream`. A blob larger than 1,000,000 bytes goes in pages, which share a `requestId`.

In the push, the record of the blob comes without its content. It has `contentEncoding: "uploaded"`, and `uploadId`, the `requestId` of the upload. The sync server takes the content from the upload. When it has no upload of this blob with this ID, it refuses the whole push with `400`. It drops an upload that no push names within 20 minutes.

A push that the sync server applies uses up its uploads: a second push with the same `uploadId` gets `400`. When a push fails, or its answer doesn't arrive, upload its blobs again with new upload IDs, then send the push again.

The sync server skips a change that it already applied only while the entity change of the row still has this `changeId`, as described in [Applying a change](#applying-a-change). After another change of the row, the other rules decide. A `note_reordering` record is then applied again, whatever the dates, and its order replaces the one that came after it. For this reason, if the push had a `note_reordering` record, pull before you send the push again. If the pull returns a `note_reordering` record of the same parent note, the order changed on the sync server since your last pull. Decide which of the two orders to keep before you send yours again.

This upload sent a blob of 40,000 bytes, and the push named it:

```
PUT /api/sync/blobs/hXyG1UY1g9VL4ZGUb4pC
Content-Type: application/octet-stream
pageCount: 1
pageIndex: 0
requestId: znKnGnAPC0
```

```
PUT /api/sync/update
Content-Type: application/json
pageCount: 1
pageIndex: 0
requestId: XkkP0destP

{
  "entities": [
    {
      "entityChange": {
        "entityName": "blobs",
        "entityId": "hXyG1UY1g9VL4ZGUb4pC",
        "hash": "rpi+NKjVOC8/DtwX22bJH1ofiOY=",
        "isErased": 0,
        "changeId": "83XmnPs3sXQJ",
        "componentId": "NA",
        "instanceId": "WireExample1",
        "isSynced": 1,
        "utcDateChanged": "2026-12-08 15:11:23.456Z"
      },
      "entity": {
        "blobId": "hXyG1UY1g9VL4ZGUb4pC",
        "content": null,
        "textRepresentation": null,
        "dateModified": "2026-12-08 17:11:23.456+0200",
        "utcDateModified": "2026-12-08 15:11:23.456Z"
      },
      "contentEncoding": "uploaded",
      "uploadId": "znKnGnAPC0"
    }
  ],
  "instanceId": "WireExample1"
}
```

### Pulling changes

```
GET /api/sync/changed?instanceId=LzQZErIyao7D&lastEntityChangeId=0&logMarkerId=FQvm1HgplV&deferBlobsOver=32768&contentAsText=1
```

The sync server answers with the entity changes that come after `lastEntityChangeId`, each with its row. This answer had 1,663 records, of which the example keeps one:

```json
{
  "entityChanges": [
    {
      "entityChange": {
        "id": 3,
        "entityName": "notes",
        "entityId": "root",
        "hash": "wpQYh93lLP",
        "isErased": 0,
        "changeId": "dz0qvXvCHCsK",
        "componentId": "NA",
        "instanceId": "3NDK34z0BJMQ",
        "isSynced": 1,
        "utcDateChanged": "2026-12-08 13:48:35.012Z"
      },
      "entity": {
        "noteId": "root",
        "title": "root",
        "isProtected": 0,
        "type": "text",
        "mime": "text/html",
        "blobId": "z4PhNX7vuL3xVChQ1m2A",
        "isDeleted": 0,
        "deleteId": null,
        "dateCreated": "2026-12-08 15:48:35.009+0200",
        "dateModified": "2026-12-08 15:48:35.012+0200",
        "utcDateCreated": "2026-12-08 13:48:35.009Z",
        "utcDateModified": "2026-12-08 13:48:35.012Z"
      }
    }
  ],
  "lastEntityChangeId": 2287,
  "outstandingPullCount": 0,
  "reminderHolds": {
    "version": "5Zu946ky.1",
    "notes": []
  }
}
```

*   `instanceId` in the query is the instance ID of the client. The sync server leaves out the changes that this instance pushed.
*   An answer can be larger than 8 MiB. The sync server adds records until their estimated size passes 8 MiB, and it still adds the record that passes this size. For example, a binary blob of 9 MiB comes in Base64, in an answer of just over 12 MiB. To keep the content of large blobs out of the answers, send `deferBlobsOver` or `maxBlobContentSize`.
*   The client applies each answer in one transaction, together with its new `lastSyncedPull`, which is `lastEntityChangeId`. While it applies an answer, the client already requests the next one.
*   An answer without records ends the pull. Its `lastEntityChangeId` can still be higher than `lastSyncedPull`, because the sync server skips the changes that the client pushed. The client saves it too.
*   An erased row comes without `entity`.
*   `deferBlobsOver=32768` asks for the blobs larger than 32 KiB without their content. After the run, the client downloads them with `GET /api/sync/blobs/:blobId`, four at a time, the smallest first. A device with a limit on the size of its blobs, such as the mobile app, sends `maxBlobContentSize` instead. It keeps such blobs without their content.
*   With `contentAsText=1`, a blob whose content is valid UTF-8 comes as a string, and its record has `"contentEncoding": "utf8"`. Other content comes in Base64.
*   `outstandingPullCount` estimates the number of entity changes that remain after this answer. The client shows it as the progress of the pull.
*   `reminderHolds` lists the notes whose reminders the sync server holds back, until the devices that changed them complete their synchronization. For more information, see <a class="reference-link" href="Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.
*   `logMarkerId` is a random value that appears in the logs of both instances, to pair their lines.

<a class="reference-link" href="Synchronisation/Sync%20client%20code/Pulling%20changes%20from%20a%20sync%20server.md">Pulling changes from a sync server</a> shows a pull, and the rules of the next section, in five languages.

### Applying a change

Trilium applies each pulled or pushed change by these rules:

1.  A change with the same `changeId` as the local entity change is already applied, and is skipped.
2.  A change of an unknown table is skipped.
3.  A row of an option that the receiving device keeps for itself is refused.
4.  The four tables of notifications have rules of their own, as described in <a class="reference-link" href="Synchronisation/Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>. For example, a removed notification never comes back, whatever the dates.
5.  Two rows of the reminder labels `reminder:state` and `reminder:activated` are merged by their values, as described in <a class="reference-link" href="Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.
6.  For every other change, [the later change wins](#the-later-change-wins).
7.  The row is stored together with its entity change, under the instance ID of the device that sent it. An erased row is deleted.

A row with a column that the table doesn't have is skipped. A blob without its content never replaces the content of a local blob. Its other columns, such as `textRepresentation`, and its hash are taken as usual.

`note_reordering` isn't a table. Its entity change records a new order of the children of a note: `entityId` is the parent note, and `entity` maps the IDs of the branches under this note that aren't deleted to their `notePosition`. The receiver writes each position into `branches`, whatever the dates, and stores the entity change. Its `hash` is `N/A`, and the content check leaves it out. ETAPI's `POST /etapi/refresh-note-ordering/root` wrote this change:

```json
{
  "entityChange": {
    "id": 2297,
    "entityName": "note_reordering",
    "entityId": "root",
    "hash": "N/A",
    "isErased": 0,
    "changeId": "Dv6oipUVpdjY",
    "componentId": "etapi",
    "instanceId": "dPeBn5frfFd9",
    "isSynced": 1,
    "utcDateChanged": "2026-12-08 15:11:23.429Z"
  },
  "entity": {
    "root_CnyyoyMeStea": 10,
    "root_TAZ6yqUumC63": 20,
    "root_8XbsRek8b2Az": 30,
    "root__hidden": 999999999
  }
}
```

### Checking the content

The sync server computes a hash for each sector of each table, from the hashes of its entity changes, as described in <a class="reference-link" href="Synchronisation/Content%20hashing.md">Content hashing</a>. A sector groups the entity changes whose `entityId` starts with the same character. `GET /api/sync/check` returns these hashes, by table and by sector, with the newest entity change of the server:

```
{"entityHashes":{"blobs":{"0":"+zWz71bfKyjk5W2DzB45UW/oX9Q=","1":"CHuYdlIW5Npn+PwzGVl7hgsNbW8=",…},"notes":{…},…},"maxEntityChangeId":2287}
```

The client computes the same hashes, and compares them. It compares only when it has pulled and pushed everything. <a class="reference-link" href="Synchronisation/Sync%20client%20code/Computing%20and%20comparing%20hashes.md">Computing and comparing hashes</a> computes and compares them in five languages.

For each sector that differs, the client and the server first check their entity changes, with `POST /api/sync/check-entity-changes` for the server. Then both queue the entity changes of the sector again, with `POST /api/sync/queue-sector/:entityName/:sector` for the server, and the next round exchanges them. After the third failed check of the same sector, the sync stops with an error.

### Finishing a run

*   `POST /api/sync/finished` marks the database of the sync server as initialized. This matters only after the first sync of a new sync server.
*   `POST /api/sync/converged` sends `{"instanceId":"LzQZErIyao7D","lastSyncedPush":1685}`: the pushes of the client are complete up to this position. The sync server then stops holding back the reminders of the notes that these pushes changed. If the client was restarted after a push and before this request, it also sends the request with the instance ID of that push.

## Conflict resolution

### The later change wins

When a device receives a change of a row that it changed too, it compares the `utcDateChanged` of the two entity changes:

*   The received change wins if its date is later than the local one, or equal to it. A blob without `textRepresentation` doesn't win over a local one of the same date that has it.
*   A received change dated after the current time counts as dated now, and its entity change is stored with the current time.
*   A local change dated after the current time loses, whatever the date of the received change.
*   When the local change wins and differs, the device queues it again, so that its next push sends it to the other devices.

For example, on a device whose clock shows 12:00, a received change dated 11:59 replaces the local change, dated 12:05.

The whole row wins. Trilium doesn't merge the values of two changes of the same row.

### Deleting and erasing

Deleting a note sets `isDeleted` to `1` on its rows. This is a change like any other, and the later change wins. After 7 days by default, the `eraseEntitiesAfterTimeInSeconds` option, Trilium erases the deleted rows: it deletes them, and sets `isErased` to `1` on their entity changes. The other devices erase the same rows when they receive these entity changes.

Trilium never deletes the entity change of an erased row. For more information, see <a class="reference-link" href="Synchronisation/Entity%20change%20tombstones.md">Entity change tombstones</a>. A blob is the exception: each device erases its unused blobs, together with their entity changes, before it computes the hashes of a content check.

### Protected notes

The title and the content of a protected note are stored encrypted, and so are those of its revisions and attachments. The sync protocol sends the rows as they are stored, so these values travel encrypted. The other columns of the note, such as `type` and `dateModified`, and its attributes and branches, aren't encrypted. A device needs the password only to open the protected session, not to synchronize. The content check compares the hashes of the entity changes, which travel with the changes, so it doesn't need the protected session either.

## Notifications

Since version 42 of the sync protocol, the notifications synchronize too, in four tables: `notifications`, `notification_marks`, `notification_private_texts` and `notification_channel_records`. Their rules differ from those of the other tables. A removed notification never comes back, whatever the dates, and a mark of a removed notification isn't stored. The `notification_deliveries` table doesn't synchronize. The rules that a sync client must follow for these tables are in <a class="reference-link" href="Synchronisation/Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.

## Reminders

Reminders add no table to the sync protocol. Every instance raises the notifications of reminders by itself. When the devices apply the same rules of the time zone, the copies of a notification have the same key, so they synchronize as one row. The answers are labels of the notes, and the sync merges two of these labels by their values. While a sync is incomplete, the instances raise no reminder for the notes that it changes. The rules that a sync client must follow for reminders are in <a class="reference-link" href="Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.

## Sync status

The sync status in the launch bar follows the messages that the backend sends during a sync:

| Status | Meaning |
| --- | --- |
| In progress | A push or a pull is running. |
| Connected, all changes synced | The last sync finished, and the device has pushed all its changes. |
| Connected, outstanding changes | The last sync finished, but the device has changes that it hasn't pushed yet. |
| Unsuccessful connection | The last sync failed, with or without changes that the device hasn't pushed yet. |
| Unknown | No sync has started since the window opened. |

Clicking the sync status starts a sync.

## Performance

*   Only the entity changes after the sync positions travel.
*   The sync server stops adding records to a pull answer once their estimated size passes 8 MiB, and the client pushes up to 1,000 entity changes at a time.
*   While the client applies a pull answer, it already requests the next one.
*   The blobs larger than 32 KiB are downloaded after the run, four at a time.
*   A server installation compresses its answers, for example with Brotli. The built-in server of the desktop app doesn't.
*   The sync server keeps the hashes of the content check until the next entity change.
*   A run skips the content check when nothing changed since the last check that passed.

To measure a sync, record one with <a class="reference-link" href="Synchronisation/Tracing%20a%20sync.md">Tracing a sync</a>.

## Error handling

### Network errors

When the sync server can't be reached, Trilium logs the error, shows the sync status as unsuccessful, and tries again at the next run. Each failed run switches between using the configured proxy and not using it.

### Content that doesn't match

When a sector still differs after three checks in one run, the sync stops. Trilium shows the toast _Sync stopped_, and the log names the table and the sector. The next run tries again.

A run also stops after 50 rounds, with the error "Sync did not converge after 50 rounds".

### Consistency checks

Trilium also checks the consistency of its database, for example for branches whose note is missing. While a sync is incomplete, the `syncIncomplete` option is `true`, and the consistency checks wait until a sync converges.

## Sync configuration

### Options

The sync settings are options that don't synchronize. They are in _Options_ → _Sync_:

| Option | Description |
| --- | --- |
| `syncServerHost` | The address of the sync server. Empty on a device that doesn't synchronize, such as the sync server itself. |
| `syncServerTimeout` | The timeout of a request, in seconds. 120 by default. |
| `syncProxy` | The proxy for the requests to the sync server. |

The `[Sync]` section of `config.ini`, or its environment variables, overrides these options, as described in [Configuration](https://docs.triliumnotes.org/user-guide/advanced-usage/configuration) in the User Guide. The address `disabled` turns synchronization off, for example on a copy of a database that synchronizes.

### Authentication

A device needs the password of the sync server only for its setup, to get the document secret. After that, it logs in with the document secret at each sync. If the sync server has a second factor, the setup also needs a code of the second factor.

## Sync API endpoints

The sync routes are in `packages/trilium-core/src/routes/api/sync.ts`, and the login route in `apps/server/src/routes/api/login.ts`. The client runs the sync in `packages/trilium-core/src/services/sync.ts`, and both sides apply the changes with `sync_update.ts`.

| Route | Used for |
| --- | --- |
| `GET /api/setup/status` | The sync version of the server, and whether it has a database. |
| `GET /api/setup/sync-seed` | The document secret, for the password. |
| `POST /api/setup/sync-seed` | The document secret, sent to a sync server without a database. |
| `POST /api/login/sync` | The login. |
| `PUT /api/sync/update` | A push. |
| `GET /api/sync/changed` | A pull. |
| `PUT /api/sync/blobs/:blobId` | The content of a large blob, ahead of the push that names it. |
| `POST /api/sync/blob-sizes` | The sizes of deferred blobs, to download the smallest first. |
| `GET /api/sync/blobs/:blobId` | The content of a deferred blob. |
| `POST /api/sync/finished` | The end of a round. |
| `GET /api/sync/check` | The hashes of the content check. |
| `POST /api/sync/check-entity-changes` | The check of the entity changes before a sector is queued again. |
| `POST /api/sync/queue-sector/:entityName/:sector` | The entity changes of a sector, queued again. |
| `POST /api/sync/converged` | The end of a run. |

On a sync server with a database, these routes need the session of a sync login, except for the setup routes and the login.

## WebSocket updates

WebSocket connects a backend to its own windows. After each transaction, including the transactions of a sync, the backend sends the entity changes of the transaction to its windows, in a `frontend-update` message. During a sync, it also sends the messages `sync-pull-in-progress`, `sync-push-in-progress`, `sync-finished`, `sync-failed` and `sync-hash-check-failed`, which the sync status shows.

## Sync scheduling

### Automatic sync

Every desktop app, server installation and mobile app runs the sync on a timer: 5 seconds after it starts, then every 60 seconds. One run at a time is possible. On a device without a sync server, such as the sync server itself, a run does nothing.

### Manual sync

*   Clicking the sync status in the launch bar starts a sync.
*   In _Options_ → _Advanced_, the _Sync_ card has two buttons:
    *   _Force sync_ sets both sync positions to 0, and starts a sync. The device then pulls and pushes every entity change again.
    *   _Fill changes_ writes the entity changes again for all the rows. The other devices then pull them again. The entity changes of erased rows stay as they are.

## Troubleshooting

*   **Non-matching sync versions:** the login fails with "Non-matching sync versions". Run the same version of Trilium on all the devices.
*   **Clocks too far apart:** the login fails when the clocks of the device and the sync server differ by more than 5 minutes. Correct the clock of the device.
*   **Sync with itself:** the sync stops with "Sync server has instance ID … which is also local". The address of the sync server points back to the device itself.
*   **Sync stopped:** a sector keeps differing from the sync server. The log names the table and the sector. _Fill changes_ and _Force sync_, in _Options_ → _Advanced_, send the entity changes again.

## Security considerations

### Data in transit

The titles and the content of protected notes travel encrypted. The other notes, the attributes and branches of protected notes, and the rest of the database travel as they are stored. For this reason, it is recommended to reach a sync server through HTTPS. For more information, see [HTTPS (TLS)](https://docs.triliumnotes.org/user-guide/setup/server/https) in the User Guide.

### Authentication

*   The login proves that the client has the document secret, without sending it. The timestamp limits the use of a recorded login to 5 minutes.
*   With the document secret, a program can log in to the sync server without the password. Every copy of the database has this secret, so a copy of `document.db` must stay as private as the password.
*   The login route limits the rate of its requests.

### One document on each sync server

A sync server holds one document. A device can log in only with the document secret of this document, which it gets during its setup.