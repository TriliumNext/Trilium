# Entity changes
Trilium records the last change of every row in the synchronized tables, in the `entity_changes` table. Synchronization reads this table to find what it has to send to the other devices. For this reason, a program that writes, changes or removes a row must also write its entity change, in the same transaction.

A program that only reads notes can ignore this table.

## The entity changes table

Each row of a synchronized table has exactly one entity change, because the pair of `entityName` and `entityId` is unique. When the row changes again, a new entity change replaces the old one.

| Column | Value |
| --- | --- |
| `id` | The number of the change. SQLite assigns it (`AUTOINCREMENT`) and never uses a number twice, so a later change has a higher number. |
| `entityName` | The name of the table, or `note_reordering` for [the order of children](#the-order-of-children) |
| `entityId` | The primary key of the row |
| `hash` | A [hash of the row](#the-hash-of-a-row) |
| `isErased` | `1` when the row was [erased](Deleting%20and%20erasing.md?bookmark=erasing), that is, removed from its table. Otherwise `0`. |
| `changeId` | 12 random letters and digits, new for each change |
| `componentId` | The part of Trilium's interface that made the change. Another program writes `NA`. |
| `instanceId` | 12 random letters and digits that identify the running program. Trilium chooses a new one each time it starts, and another program must do the same. |
| `isSynced` | `1` when the change synchronizes. It is `0` only for the [options that stay on one device](Options.md?bookmark=synchronized-options). |
| `utcDateChanged` | When the row changed, in [UTC](Values.md?bookmark=dates-and-times) |

These tables have entity changes:

| `entityName` | Primary key | `utcDateChanged` |
| --- | --- | --- |
| `notes` | `noteId` | `utcDateModified` of the row |
| `branches` | `branchId` | `utcDateModified` |
| `attributes` | `attributeId` | `utcDateModified` |
| `attachments` | `attachmentId` | `utcDateModified` |
| `revisions` | `revisionId` | `utcDateModified` |
| `blobs` | `blobId` | `utcDateModified` |
| `options` | `name` | `utcDateModified` |
| `etapi_tokens` | `etapiTokenId` | `utcDateModified` |
| `notifications` | `notificationId` | `utcDateModified` |
| `notification_marks` | `markId` | `utcDateCreated` |
| `notification_private_texts` | `notificationId` | `utcDateModified` |
| `notification_channel_records` | `recordId` | `utcDateModified` |

The other tables, such as `recent_notes` and `sessions`, belong to one device and have no entity changes.

## Writing an entity change

After writing a row, write its entity change with this statement, in the same transaction:

```sql
INSERT OR REPLACE INTO entity_changes
    (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
VALUES
    (:table, :key, :hash, 0, :random12, 'NA', :instanceId, 1, :utcDateModified);
```

*   Leave out `id`. SQLite then gives the row a new, higher number. Synchronization sends the changes whose number is higher than the last one it sent, so it doesn't notice an entity change that was changed in place with `UPDATE`.
*   Create a new `changeId` each time. A device skips a received change when its own entity change of the same row has the same `changeId`.
*   Create one `instanceId` for each run of the program, and use it for all its changes. Never copy the value from an existing entity change: synchronization doesn't send a change back to the instance that it came from.
*   Use the same date for the row and for its entity change. For an [imported note](Notes%20and%20branches.md?bookmark=adding-a-note) with an older date, use the current time in the entity change. When two devices changed the same row, the change with the later `utcDateChanged` wins, and if the dates are equal, the one that a device receives. Its row then replaces the other one completely, because Trilium doesn't merge the columns. Three kinds of changes follow other rules: the [order of children](#the-order-of-children), notifications, and the labels `reminder:state` and `reminder:activated`, which only Trilium writes. For the last two, see <a class="reference-link" href="../../Concepts/Synchronisation/Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a> and <a class="reference-link" href="../../Concepts/Synchronisation/Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.
*   For an option, write the `isSynced` of its row instead of `1`: see [Changing an option](Options.md?bookmark=changing-an-option).
*   Write the entity change of a row after the entity changes of the rows that it refers to: first the blob, then the note, its branch, its attributes and its attachments. A parent comes before its children, and a relation after its target. Synchronization sends the changes in the order of their `id`, with at most 1,000 in one request. When a server [checks its database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) between two requests, it treats the rows that haven't arrived yet as missing. For example, it then deletes a branch whose note or parent is missing, and erases an attachment or a revision whose blob is missing, on all devices.
*   Never write an entity change with an `entityName` other than `note_reordering` and the names in the table above. It stops the synchronization of the whole document.
*   Don't write a date in the future. A device treats a received change with a future date as changed now, and its own change with a future date loses against every received change of the same row.

### What happens without entity changes

The [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) finds only some of the missing entity changes:

| What the program did | Result |
| --- | --- |
| It added a row without an entity change. | Trilium creates the entity change with a random hash, so the row synchronizes. |
| It changed a row and left the old entity change. | The check doesn't notice it. If Trilium already sent the old entity change, the change stays on this device, and a later change from another device replaces it. |
| It removed a row and left its entity change. | Trilium deletes the entity change. The other devices keep the row, and the next synchronization can bring it back. |
| It removed the row and marked its entity change as erased. | This is the right way to [erase](Deleting%20and%20erasing.md?bookmark=erasing) a row. The other devices remove the row too. Don't do this with ETAPI tokens and options, which Trilium never erases: another device removes the token only at its next check, and keeps the option. |

## The hash of a row

The hash lets two devices find the rows that differ, without comparing the rows themselves. Trilium computes it when it writes a row, and sends it with the row. Nothing computes it again to validate a row: a device stores the hash that it receives. Whether a device takes a received change depends on the date and not on the hash, so a change that leaves the hash the same, such as a new `position` of an attribute, synchronizes too. The hash must change when one of the values that it covers changes, because devices take rows with equal hashes for equal. A program that computes it differently from Trilium doesn't damage anything.

A program should still compute the same hash as Trilium:

1.  Take the values of the row, in the order of the next table.
2.  Write a `|` before each value, and join them. Write `NULL` as `null`, and the columns marked with \* as `true` or `false`.
3.  If the row is deleted (`isDeleted` is `1`), append `|deleted`.
4.  Normalize the text to the Unicode form NFC, and encode it as UTF-8.
5.  Compute the SHA-1 hash, and encode it in Base64.
6.  Keep the first 10 characters.

| Table | Values, in order |
| --- | --- |
| `notes` | `noteId`, `title`, `isProtected`\*, `type`, `mime`, `blobId` |
| `branches` | `branchId`, `noteId`, `parentNoteId`, `prefix` |
| `attributes` | `attributeId`, `noteId`, `type`, `name`, `value`, `isInheritable`\* |
| `attachments` | `attachmentId`, `ownerId`, `role`, `mime`, `title`, `blobId`, `utcDateScheduledForErasureSince` |
| `revisions` | `revisionId`, `noteId`, `title`, `description`, `source`, `isProtected`\*, `dateLastEdited`, `dateCreated`, `utcDateLastEdited`, `utcDateCreated`, `utcDateModified`, `blobId` |
| `options` | `name`, `value` |
| `etapi_tokens` | `etapiTokenId`, `name`, `tokenHash`, `utcDateCreated`, `utcDateModified`, `isDeleted`\* |
| `notifications` | `notificationId`, `id`, `raisedAt`, `tag`, `noteId`, `category`, `type`, `attentionLevel`, `isSensitive`\*, `producer`, `content` |
| `notification_marks` | `markId`, `notificationId`, `kind` |
| `notification_private_texts` | `notificationId`, `content` |
| `notification_channel_records` | `recordId`, `channelId`, `kind`, `content` |

The position of a branch and the dates of most tables aren't part of the hash.

For example, a note with the ID `aBcDeFgHiJkL`, the title `Shopping`, the type `text`, the MIME type `text/html` and the blob ID `i4O2Yn3SE4T6Y9hqOYjB`, which isn't protected, gives this text and this hash:

```
|aBcDeFgHiJkL|Shopping|false|text|text/html|i4O2Yn3SE4T6Y9hqOYjB
la5NQEJ9e9
```

After the note is deleted, `|deleted` follows the text, and the hash is `EB8NcvRtrY`.

An attachment, a revision with an empty description, and an option give these results:

```
|mIlKpIcTuRe1|aBcDeFgHiJkL|image|image/png|milk.png|64tUiRYWcurEhWK5HkS5|null
92iyUi28yH

|rEvIsIoN0001|aBcDeFgHiJkL|Shopping||auto|false|2026-12-26 12:00:00.000+0200|2026-12-26 12:30:00.000+0200|2026-12-26 10:00:00.000Z|2026-12-26 10:30:00.000Z|2026-12-26 10:30:00.000Z|o5bixpGAzSFn62WCt2Ox
0KeVhut/Iu

|theme|next
wn7mJOKIIl
```

In the rows that this version of Trilium writes, some hashes differ from these steps:

*   **Attachments.** When Trilium creates an attachment, it writes `undefined` instead of `null` for the `utcDateScheduledForErasureSince` that is `NULL`. When it saves an attachment that it loaded from the database, it writes `null`. Both hashes are in databases. Another program always writes `null`.
*   **Deleted ETAPI tokens.** `isDeleted` is written as `false`, followed by `|deleted`.
*   **Options.** When the value of a number ends with [`.0`](Options.md?bookmark=values), the hash covers the number without it, such as `1209600` for `1209600.0`. The hashes of `lastSyncedPull`, `lastSyncedPush` and the records of reminders belong to an earlier value, because Trilium only writes the value.

Other hashes in a database can differ too. Earlier versions of Trilium computed some of them in other ways, and Trilium writes a random hash when it creates a missing entity change. A different hash is therefore no sign of damaged data.

### The hash of a blob

The hash of a blob covers its content. It isn't shortened, so it has the 28 characters of the complete Base64 text:

1.  Take the stored content as text. If it is stored as bytes, decode them as UTF-8, and replace each invalid sequence with U+FFFD. Keep a byte order mark.
2.  Join `blobId`, a `|` and this text. If `textRepresentation` isn't `NULL` and isn't empty, append a `|` and its value.
3.  Normalize the result to NFC, encode it as UTF-8, compute its SHA-1 hash, and encode the hash in Base64.

For example, the blob of the content `<p>Secret</p>`, which isn't protected, has the hash `3tSKv+oQyEbrRVhgg0Wg697ydGI=`. It comes from the text `i4O2Yn3SE4T6Y9hqOYjB|<p>Secret</p>`.

Binary content is often invalid UTF-8. The number of U+FFFD characters depends on the decoder. Trilium follows the WHATWG Encoding Standard, like the `TextDecoder` of a browser: one U+FFFD replaces the bytes of an invalid sequence up to the first byte that can't continue it. For example, the 11 bytes `41 F0 9F 98 42 ED A0 80 43 E2 82` become the 8 characters `A`, U+FFFD, `B`, U+FFFD, U+FFFD, U+FFFD, `C`, U+FFFD. The blob with these bytes has the ID `C2dXME9WJqTRpgJQ3I0r` and the hash `clp6Fm4zJCEJFtxsrQKM2MeDc80=`.

The decoded text can also have noncharacters such as U+FFFE, and some libraries refuse to normalize them. In this case, normalize the parts before and after such a character separately.

### Hashes of protected rows

For a [protected](Protected%20notes.md) blob, the hash covers the stored content, which is encrypted. The password isn't needed to compute it.

The `title` of a protected note, attachment or revision is also part of a hash. Trilium uses the decrypted title when it saves the row while the user has the protected notes unlocked. Otherwise, it uses the stored title, or the text `[protected]` for a revision. All three forms occur in databases. Another program should use the stored, encrypted title, because the hash then doesn't depend on anything that is secret.

## The order of children

Moving a note among its siblings changes the `notePosition` of several branches. Trilium records the new order once, for the parent note, and not for each sibling that got another position. When a program changes only positions, it writes one entity change with these values:

| Column | Value |
| --- | --- |
| `entityName` | `note_reordering` |
| `entityId` | The ID of the parent note |
| `hash` | `N/A` |
| `isErased` | `0` |
| `isSynced` | `1` |
| `utcDateChanged` | The current time |

There is no table with this name. Synchronization reads the positions of all the live branches under the note from `branches` when it sends the change. The `utcDateModified` of the branches stays the same. Only the branch of the note that the user moved gets a new date from Trilium, and an entity change of its own. A device applies every order that it receives, even one that is older than its own.

## Removed rows

*   **Deleted rows** stay in their table with `isDeleted` set to `1`. Their entity change is an ordinary one, with `|deleted` in the text of the hash.
*   **Erased rows** are no longer in their table. Their entity change stays, with `isErased` set to `1` and with the hash that the row had. Through it, the other devices learn that the row is gone. Only when a branch is [added again](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note), its new entity change replaces the erased one. For more information, see <a class="reference-link" href="../../Concepts/Synchronisation/Entity%20change%20tombstones.md">Entity change tombstones</a>.
*   **Unused blobs** are removed together with their entity changes. The same applies to the marks and the private text of a removed notification.
*   **Rows of a removed table** can still have erased entity changes, although the table no longer exists. For example, a document that was used with the AI features of v0.94 can have some with the `entityName` `note_embeddings`. A reader ignores them, as Trilium does.

[Deleting and erasing](Deleting%20and%20erasing.md) describes which rows belong to a deleted note.

## Synchronization

The protocol between two devices, how a conflict is decided, and how devices compare the hashes of many rows at once are described in <a class="reference-link" href="../../Concepts/Synchronisation.md">Synchronisation</a> and <a class="reference-link" href="../../Concepts/Synchronisation/Content%20hashing.md">Content hashing</a>. A program that writes to the database needs neither.