# Changes and registers
Sync v2 splits each entity into **registers**, fields that are independent units of conflict, and synchronizes **changes**, groups of register writes that the relay accepts or rejects together.

## Registers

| Entity | Registers |
| --- | --- |
| Note | `title`, `type` and `mime` together, `content` (a small blob itself, or the chunks of a larger one on the relay), `extractedText`, `protection`, `scopes` (the scopes that hold the note), `owner` (only with several users, see <a class="reference-link" href="Multiple%20users.md">Multiple users</a>), `dates`, `existence` |
| Branch | `position`, `prefix`, `existence`. The note and the parent identify the branch, so they never change. |
| Attribute (label or relation) | `value`, `position`, `existence`. The type, the name and whether it is inheritable never change: a new one of these is a deletion and a creation. |
| Attachment | `title`, `role` and `mime` together, `content`, `extractedText`, `protection`, `position`, `scheduledErasure` (when it was found to be unused), `dates`, `existence`. The owner, a note or a revision, never changes. |
| Synced option | `value`. Device options never leave the device. |
| ETAPI token | `name`, `tokenHash` and the creation date together, `existence` |
| Revision | `description`, `title`, `content`, `protection`, `existence`, and `origin`: its source and its dates, written once. Only the description is edited. The title and the content change only when the note is protected or unprotected. |
| Notification | One register for each generation, its marks and its private text, all written once, and one for each notification ID with its newest erased generations. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>. |
| Record of a notification channel | `content` |
| Device | For each scope, the notes whose reminders wait for its changes. See _Reminders while changes wait_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. |

A blob has no registers, as it never changes. It belongs to the `content` registers that hold or name it. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

The list of recent notes isn't synchronized, as today.

A new title on one device and new content on another are then two writes to different registers, and don't conflict.

State that belongs to a device or a user, such as whether a branch is expanded, isn't a register of the entity. It stays on the device, or becomes a register of the user.

### Dates

A modification date changes with every edit. If it were a register, a new title on one device would conflict with new content on another. The dates are therefore not written on their own:

*   **Each value carries the time at which it was written**, in UTC and in the local time of its device. It is inside the encryption.
*   **The modification date of an entity is the time in its latest write**, by the order of the relay, not by the clocks. All devices therefore show the same date. For a note, the writes of `title`, `type` and `mime`, `protection` and `content` count, as today. For an attribute, a branch or an option, all writes count. Writes that still wait in the outbox are the latest.
*   **The `dates` register holds the creation date**, and is written with the entity. It can also hold a modification date that was set on purpose, as by an import or by `setDateCreatedAndModified()`. That date counts until a later change writes the entity.
*   **Two values that differ only in their time are equal.** If two devices write the same title, nothing is left to push for the second one. The hash of the decrypted value in the table of registers also leaves the time out.

The columns in the database stay as they are. A device fills them when it applies a change.

#### What uses the dates

The dates come from the clocks of the devices. They never decide which of two edits stays, but some features depend on them, as today:

| Feature | What it does with the time | With a wrong clock |
| --- | --- | --- |
| The state of reminders and notifications | It compares the times of two answers, or of two erased generations. This is the only case in which a time settles a conflict. See _Reminders and notifications_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. | The wrong answer can win. |
| Reminders | Each device compares the date of a reminder with its own clock. | The reminder is raised too early or too late on this device. |
| `#sorted` by `dateCreated` or `dateModified` | It orders the children by these dates, and writes their positions. | The note is at the wrong place, but at the same one on every device. |
| Erasure | It compares the date of the deletion with the clock. See _Who erases_ in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>. | A device whose clock is ahead erases too early, for all devices. |
| Revisions | A new one is saved once the last one is older than `revisionSnapshotTimeInterval`. | There are more or fewer revisions. |
| Search and _Recent changes_ | They filter and order by date. | The note is listed at the wrong place. |

### Choosing registers

A register is a value whose parts only make sense together, and that the user edits as one thing.

*   **Too coarse**, such as the whole row in v1, and unrelated edits conflict.
*   **Too fine**, and edits that must stay consistent are accepted separately: `type` and `mime` are one register, as two could combine into a code note with the MIME type of a canvas. Each change also carries more register keys, and the relay learns more about which fields change together.
*   A title is one register, not one per word or character. Two edits of a short string accepted separately produce a title that nobody wrote. A conflict is settled by a merge that sees both versions instead. See <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.

### Branches and moves

The ID of a branch is made of its parent and its note, `<parentNoteId>_<noteId>`, as `BBranch.beforeSaving()` sets it. A branch therefore can't change its parent. As today, moving a note deletes its branch and creates another one:

| Branch | Registers that the move writes |
| --- | --- |
| The old one | `existence`: deleted |
| The new one | `existence`, `position` and `prefix` |

*   **The move is one change**, which also writes the `tree` register. Another device never sees the note in both places, or in none.
*   **The ID is the same on every device.** Two devices that clone a note to the same parent write the same registers, so the second is rejected instead of creating a duplicate.
*   **A branch can come back.** Moving a note to another parent and back writes the `existence` of the first branch again, based on its deletion. If the branch was erased in the meantime, it is created again. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.

### Deletions

Deleting a note also deletes its branches, attributes and attachments, the relations of other notes that point to it, and the notes below it that have no other parent. `deleteBranch()` gives all of them the same random `deleteId`, and `restoreNoteAndDescendants()` uses it to find what to restore. Another device can therefore restore the whole subtree only if it knows this ID.

The ID is in the value of `existence`, for a note, a branch, an attribute or an attachment:

| The entity | The value of `existence` |
| --- | --- |
| Exists | `{ "deleted": false }` |
| Was deleted | `{ "deleted": true, "deleteId": "kX3vQ9aLm2" }`. The ID is `null` if the entity was deleted alone, such as a label. |

*   **It isn't a register of its own**, as it only makes sense together with the deletion. An entity could otherwise have the deletion of one device and the ID of another.
*   **The ID of the change can't replace it.** One change can delete several notes that the user can restore one by one, as when several are selected in the tree. A change that is pushed again after a conflict can also get a new ID, but keeps the `deleteId`.
*   **What was deleted before keeps its own ID.** If a label was removed last week, and its note is deleted today, restoring the note doesn't bring the label back.
*   **Restoring is one change.** It writes the `existence` of everything that it restores, and `tree`. Another device never sees half of the subtree.
*   **The relay learns nothing from it**, as the value is encrypted.

Two devices can delete the same note, each with an ID of its own. See _Two deletions of the same note_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.

### Protection

The title and the content of a protected note are encrypted with the key of protected notes. A change of `protection` therefore also writes `title`, `content` and `extractedText`, encrypted again, in the same change. Otherwise, another device could receive a title encrypted with one key and content with another.

A device that can't read one of the registers of the note can't protect it. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.

Protecting a note also protects its attachments and its revisions, so the change writes the same registers of each of them too, and every new blob is uploaded before it. This is a large change, which needs progress in the interface.

### Extracted text

The text extracted from a file, by OCR or from a document, is the `extractedText` register of the note or the attachment that holds the file. In v1, it belongs to the blob, and `putBlobEntityChange()` records the blob again when its text is filled in. In Sync v2, the text synchronizes without an upload of the file.

*   **It isn't a register of the blob.** The name of such a register would be made from a hash of the content, and would reveal to somebody who holds the name key whether the document contains a known file. A register of the note also follows the note to its scopes.
*   **The value holds the `blobId` of the file it was extracted from.** If the file was replaced in the meantime, a device ignores the text, and extracts it again.
*   **The database stays as it is.** A device stores the text in `blobs.textRepresentation`. When it extracts a text itself, it writes the register of every note and attachment that has this blob.
*   **Registers that share a blob can hold different texts.** Two devices with different scopes can each extract the text of the same file for another note, without a conflict. The column then holds the text of the register with the highest head, among those that the device holds and that name this blob. The result doesn't depend on the order in which a device receives them, also from a snapshot. The other registers keep their values on the relay, and nothing is pushed to make them equal.
*   **A revision has no such register**, as search doesn't read the text of revisions.
*   **It is encrypted with the key of protected notes** when the note is protected, like the content.

## Register keys

The key of a register is a name, not a key that encrypts something, and never changes. It has three parts, each an HMAC with SHA-256 and the name key, cut to the size in the table. For the value of the label `xyz789` of the note `abc123`:

| Part | Made from | Size |
| --- | --- | --- |
| The **home**: the note that the entity belongs to | `HMAC(nameKey, "note:abc123")` | 16 bytes |
| The entity | `HMAC(nameKey, "note:abc123/attribute:xyz789")` | 16 bytes |
| The field | `HMAC(nameKey, "note:abc123/attribute:xyz789/value")` | 8 bytes |

The names are written in one form only, as another form would give another key:

*   **A note that is its own home** is named once: `note:abc123`, not `note:abc123/note:abc123`. A built-in note has `_hidden` as its home, such as `note:_hidden/note:_lbBookmarks`.
*   **In an ID, `%` is written as `%25`, and `/` as `%2F`.** Two names could otherwise be the same text, as a script or an old database can have any ID.
*   **The `tree` register belongs to the document**, not to a note. Its name is `document/tree`, and its home and its entity are both `document`.
*   **The key is written in lowercase hexadecimal**, with 80 characters.

The first two parts together are the **handle** of the entity. For a note that is its own home, both are the same. The relay can compare the parts, but can't tell which entity or field they name. As the field is made from the whole name, it also can't tell that two registers of different notes are both titles.

### The home of an entity

| Entity | Home |
| --- | --- |
| Note | The note itself |
| Branch | The parent note |
| Attribute, attachment, revision | The note it belongs to. For an attachment of a revision, the note of the revision. |
| Record of a notification channel | The note of the channel |
| The register of a device for a scope | The root note of the scope |
| Built-in note, whose ID starts with `_`, and every entity above whose home would be such a note | `_hidden` |
| Synced option, ETAPI token, notification, context of a scope | `_hidden` |

The home never changes, as an entity never moves to another note. Apart from the built-in entities, it is also what decides the scopes of an entity: a branch is in the scopes of its parent, and an attribute in those of its note.

### Why the key holds the handle

Everybody who receives a scope has the name key, and some names can be predicted, such as the branch `_lbBookmarks_<noteId>` of a future bookmark. If each change only stated to which entity and scope a register belongs, a person with one shared scope could create such a register in their own scope first. The real creation, with a base of 0, would then be rejected each time. Its device might never receive the write that blocks it, as it is in a scope that it doesn't hold.

*   **A register can't belong to the wrong entity**, as its key holds the handle. There is nothing to state, and nothing that the relay must compare.
*   **An entity can't be created in the wrong scope.** When a handle is new, the relay looks up its home. The home must be a note that is its own home, and exist or be created by the same change, and the device must have the right to write in one of its scopes. The entity then gets the scopes of its home. The branch of a bookmark has the home `_hidden`, as its parent is a built-in note, so only devices that can write to the system scope can create it.
*   **A new note is its own home**, and its change names its scopes, in which the device must have the right to write. Its ID is random, so nobody can take it in advance. The IDs of built-in notes are known, also those that a later version adds. This is why these notes, and everything that belongs to them, have the home `_hidden`. It is created with the document, like `root` and the `tree` register.

The relay can't check that the parts were made from the right names. A writer can therefore create registers without a meaning, but only in a home that they can write to. The devices find them, as the name inside the encryption doesn't match the key. See _Wrong names_ in <a class="reference-link" href="Checks.md">Checks</a>.

With several users, the server is in trusted mode. It can read the names, and applies the rules of <a class="reference-link" href="Multiple%20users.md">Multiple users</a> instead, which put some entities of the hidden subtree into personal scopes.

## Changes

A change is a group of register writes that must succeed or fail together. Creating a note, for example, writes the note, its branch and its attributes in one change.

```
{
    deviceId, clientChangeId, counter,
    log: the ID of the log that base and seen belong to,
    base: { registerKey → seq, or clientChangeId of an own change, it is based on },
    seen: seq,
    writes: [ registerKey, … ],
    segmentHashes: { registerKey → hash of its segment },
    erases: [ entityHandle, … ], only for an erasure,
    scopes: [ scopeId, … ],
    changeKeyHashes: [ the hash of each change key, … ],
    changeKeys: [ { scopeId → { generation, ephemeralKey, change key encrypted for the scope } }, … ],
    addedKeys: [ { deviceId, clientChangeId, index, scopeId → { generation, ephemeralKey, key } }, … ], only for a scope change,
    segments: [ { registerKey, changeKey: index in changeKeys, chunks: [ chunkId, … ], nonce, ciphertext }, … ],
    checks: { scopeId → { log, state }, the hashes of the device at seen },
    recovers: { registerKey → { log, seq } }, only for writes that a restored relay lost,
    dataVersion,
    signature
}
```

This is what a change means, not how it is sent. See <a class="reference-link" href="Wire%20format.md">Wire format</a>.

*   `counter` grows with each change that the device sends. It stops the relay from sending an old change again as a new one. See _Checking each change_ in <a class="reference-link" href="Checks.md">Checks</a>.
*   `log` is the ID of the log in which the numbers of `base` and `seen` were given. The relay refuses a change that names another log than its current one. The device then connects again, adapts the change, and sends it again. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.
*   `base` holds, for each register the change writes, the head that the device knew. It also holds the registers that the change reads, which means that it depends on them without writing them. See [What a change reads](#what-a-change-reads) below. If the device itself wrote the register in a change that isn't accepted yet, the entry names that change instead. See [Changes that wait in the outbox](#changes-that-wait-in-the-outbox) below.
*   `seen` is the cursor of the device when it made the change: the last sequence number it had applied. For a change in several scopes, it is the lowest of their cursors. It is lower if a waiting change hid something from the user, as described in _A deletion of an edited note_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. It tells the relay which changes the device didn't know about. See <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   `segments` holds one encrypted value for each write. Inside the encryption, next to the value, are the name of the register, such as `note:abc123/title` or `note:abc123/attribute:xyz789/value`, the time of the write, and `minReaderVersion`, the oldest version of Trilium that can read the value. A value that only a data migration wrote also holds `migratedFrom`, the position of the last edit before it. Any device can read these fields, even if it can't read the value. The device needs the name, as it can't get it back from the register key. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>. `changeKeys` holds the keys that open them: one for each note and each branch that the change writes, encrypted for each scope that holds it. The device finds these scopes in the `scopes` register of the home. `changeKeyHashes` holds a hash of each, in the same order. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
*   `addedKeys` holds the change keys of earlier changes, encrypted for the new scope of the notes that this change moves. It names each change by its author and its `clientChangeId`, and the key by its index. See <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
*   `erases` names entities that are erased. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.
*   `chunks` lists the chunks that the value of the segment needs, which only a `content` register has. The relay accepts the change only when all of them are stored.
*   `recovers` names the position that a write had before the relay was restored from a backup, so that several devices can bring back the same write. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.
*   `dataVersion` is the number of the last data migration that the device had run when it made the change. A change that waits in the outbox during an update keeps its number. A device with a newer one migrates the values that it receives. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.
*   `checks` lets the other devices compare the log and the data of this device with their own. See <a class="reference-link" href="Checks.md">Checks</a>.
*   `signature` is made with the key of the device over the metadata, without `changeKeys` and `addedKeys`, and the hash of each segment with its `chunks` (`segmentHashes`), so the relay and the other devices know who made the change.

A register write always holds the whole new value, never a difference. The latest write of a register is therefore its current value, which makes <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a> possible without reading the content.

### What a change reads

A change reads the `existence` of everything that must not be deleted for the change to make sense:

| The change writes | It reads the `existence` of |
| --- | --- |
| Any register of an entity | That entity |
| An attribute, an attachment or a revision | The note it belongs to |
| A new relation, or a new target of a relation | The target note as well |
| A branch: a new note, a clone, a move or a new position | The note and its parent. For a move, the new parent. |
| The deletion of a branch of a note that stays | Another branch of the note, which keeps it. See _Clones_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. |

A change that puts a note between its siblings also reads the `position` of the sibling before and the one after. See _Positions_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.

A change that adds an entity to a note, such as a child, an attribute or an attachment, also reads the `scopes` of that note. See <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.

A change that writes the title, the content or the extracted text of a note, a revision or an attachment, also a new one, reads the `protection` of the note. Otherwise, it could add readable text to a note that another device protected in the meantime.

A change that raises a notification, marks it or writes its private text also reads the register of its erased generations. Without this, a mark could be accepted after the dismissal, or a dismissed notification could be raised again once the marker of its erasure was collected. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.

A register that the change also writes isn't a read: a deletion writes the `existence` of the note, and a new note writes its own.

**A change reads only what its device holds**, which means registers in the scopes of the document that it subscribes to. It leaves out the others, and the relay refuses them. See _Which registers a change can name_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. This affects two cases:

*   **The target of a relation** can be in another scope, or be a built-in note, which each Trilium has by itself.
*   **The note of a bookmark** can be missing on a device that holds its branch, for example when the user orders the bookmarks.

If such a note was deleted in the meantime, the relation or the branch points to a note that is gone. The device shows it in the same way as one that points to a note it doesn't hold.

Reads protect an edit in both orders. If the deletion is accepted first, the edit is rejected, because its base is old. If the edit is accepted first, the deletion is rejected, because the device that deleted the note hadn't seen the edit. See the examples in <a class="reference-link" href="Examples.md">Examples</a>.

### Why one segment for each write

With one ciphertext for the whole change, the relay couldn't drop an old value while another value of the same change is still current. A change that wrote a title and the content, followed by a change of the title only, would keep the old title on the relay until the content is written again. With segments, the relay drops the segment of the old title. The same applies to chunks: if one list named the chunks of the whole change, a title that is still current would keep the chunks of an old content. The signature covers the hashes of the segments, so the rest of the change can still be verified.

## On a replica

*   **Writing.** At the end of a transaction, the device compares the rows that were touched with their old versions, and writes one change with the registers that differ into an outbox, in the same transaction. See [Finding what was written](#finding-what-was-written) below.
*   **A protected title is compared decrypted.** `getPojoToSave()` encrypts the title again at each save, with a new random IV, so the stored title differs even if the user only edited the content. If the decrypted title is the same, the old ciphertext must be kept. Otherwise, every save of a protected note would write `title`, and conflict with a new title on another device.
*   **A transaction is one change.** Everything saved in one transaction goes into the same change. Only the migrations of the data write one change for each note. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>. `moveBranchToNote()` saves the new branch and deletes the old one separately, and a script can call it without a transaction, so it must open one of its own.
*   **A table of registers.** The device keeps the head of each register and two hashes, from which it takes the base of a change and computes the checks. See <a class="reference-link" href="Checks.md">Checks</a>.
*   **An accepted change stays in the outbox until the stream names it.** It is no longer pending, but the device needs its copy to check the stream. See _The cursor_ in <a class="reference-link" href="Transport.md">Transport</a>.
*   **The outbox keeps the base values.** Each pending write stores the value it replaced, not only the sequence number it is based on. The database already holds the local edit, so a merge after a rejection needs the base from the outbox.
*   **The outbox keeps its base blobs.** `deleteBlobIfNotUsed()` deletes a blob once no note, attachment or revision refers to it, which happens to the old content as soon as a note is saved. It must also count the base blobs of the outbox, or a merge of content after a rejection has no base.
*   **A pending write isn't overwritten.** If an accepted change writes a register that also has a write in the outbox, the device keeps the local value in the database, and stores the accepted value and its sequence number in the outbox, for the merge.
*   **Applying.** A replica checks accepted changes and applies them in the order of the relay, without writing changes of its own, and emits the same `ENTITY_CHANGE_SYNCED` and `ENTITY_DELETE_SYNCED` events as today. Froca and the interface stay as they are.
*   **Applying verifies, but decides nothing.** The device first checks that the relay was right to accept the change, as described in <a class="reference-link" href="Checks.md">Checks</a>. Apart from pending writes, it then writes the values in order. Every rule that merges or chooses a value runs before a change is accepted, so devices with different versions can't disagree.

### Finding what was written

Hooking into `save()` isn't enough, as some of Trilium writes with SQL directly:

| Code | What it writes |
| --- | --- |
| `sortNotes()`, `moveBranchBeforeNote()`, `moveBranchAfterNote()`, `cloneNoteAfter()` and the creation of a note after another one | The positions of siblings |
| The consistency checks | Repaired names and blob IDs |
| `setDateCreatedAndModified()` | Dates |
| The extraction of text | `blobs.textRepresentation` |
| The migrations of the data | Notes, attributes and options |
| Scripts, through `api.sql` | Anything |

Triggers of SQLite find all of these. They only note which row was touched, and its old values:

1.  While Sync v2 is enabled, the device creates a `TEMP` trigger for `INSERT`, `UPDATE` and `DELETE` on each table with synchronized entities. The first time that a transaction touches a row, the trigger writes its key and its old values to the table `sync2_touched`. For a blob, it writes only the key.
2.  At the end of the outermost transaction, before the commit, `transactional()` and `transactionalAsync()` compare these rows with their current versions, write the change with its base values into the outbox, and empty the table.
3.  A statement outside a transaction leaves its entry in the table. It is handled by the next transaction, and at the latest before the next push.

*   **`TEMP` triggers belong to the connection.** They aren't part of the database file, so they need no migration, and disappear when v2 is disabled.
*   **Applying a change from the relay** touches rows too. The device first handles the entries that are already in the table, then applies the change, and empties the table without writing a change of its own.
*   **A column without a register**, such as `isExpanded`, makes no difference, so nothing is written.
*   **A row that is gone is never taken for an erasure.** If a script or a bug deleted it, nothing is pushed, and the local check reports it. Otherwise, one wrong `DELETE` would erase the notes on every device. `erase.ts` no longer deletes rows itself: it writes an erasure into the outbox, and the rows are deleted once it is accepted. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>.
*   **Old blobs must outlive the transaction.** `deleteBlobIfNotUsed()` runs before the outbox is written. It must therefore also keep the blobs that `sync2_touched` names, or a later merge has no base.
*   **The rows show what was written, not why.** The reads of `existence` and `protection` follow from the rows. Code that depends on something else must name it during the transaction, such as the neighbors of a position. In the same way, `setDateCreatedAndModified()` must say that it sets a date on purpose, as every save changes `dateModified`.

Three details of SQLite matter, which a test with SQLite 3.54 confirmed:

*   **The trigger must not use `INSERT OR IGNORE`** to keep the first version of a row. `upsert()` saves entities with `ON CONFLICT … DO UPDATE`, and this clause replaces the one in the trigger. Saving the same note twice in one transaction would then fail. `INSERT … SELECT … WHERE NOT EXISTS` works.
*   **A table that a migration creates again loses its triggers**, so they are created after the migrations of the schema, and before those of the data, in the same transaction. If it fails, they are gone as well. See _How a data migration is recorded_ in <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.
*   **`INSERT OR REPLACE` hides the old values**, as it doesn't run the trigger for `DELETE` by default. Trilium uses it only for `entity_changes`, but a script can use it too. The device then still finds the registers that changed, by the hashes in its table of registers, but a later merge has no base.

Two cases remain, which the local check finds: another program that writes to the database file, and Trilium started without v2. See <a class="reference-link" href="Checks.md">Checks</a>.

## Changes that wait in the outbox

A device keeps working while its changes wait, offline or for the answer of the relay. A later change can then depend on an earlier one that has no sequence number yet: a second edit of the same title, a label on a note created offline, or a second move, as every move writes `tree`.

### A base without a sequence number

An entry of `base` is one of these:

*   **A sequence number**, if the last write of the register that the device knows is accepted.
*   **The `clientChangeId` of a change of the same device**, if that change wrote the register and isn't accepted yet.

```
c1: creates a note      base { note/existence: 0, … }
c2: renames the note    base { note/title: c1, note/existence: c1 }
c3: renames it again    base { note/title: c2, note/existence: c1 }
```

The relay resolves such an entry by looking at the change that is the head of the register. The entry is current if that change comes from the same device and has that `clientChangeId`. This needs no table of its own, as the relay keeps a change for as long as it is the head of a register.

The device can therefore send `c1`, `c2` and `c3` without waiting for the answers in between. It gives a change its `counter` and signs it when it sends it, not when it enters the outbox, and replaces the names of changes that were accepted in the meantime with their sequence numbers.

### Joining changes

A new change is joined with the last one in the outbox if that one wasn't sent yet and writes the same registers. The joined change keeps the base, the base values and the `seen` of the first, and takes the values of the second. An hour of typing offline in one note is then one change with one blob, not hundreds.

Only the last change is joined, as the changes between an older one and the new one can depend on the older one. A change that was sent is never altered, as the relay can have accepted it already.

The device marks a change as sent in the database before it sends it, not after. If the app stops in between, the change only looks sent, and is sent again. The other way round, a new edit could be joined with a change that the relay already has: the relay would recognize the `clientChangeId`, answer that the change is accepted, and the new edit would be lost. See _Retries_ in <a class="reference-link" href="Transport.md">Transport</a>.

### When an earlier change is rejected

See _Changes while offline_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.