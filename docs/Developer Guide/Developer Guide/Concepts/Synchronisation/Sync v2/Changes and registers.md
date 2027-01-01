# Changes and registers
Sync v2 splits each entity into **registers**, fields that are independent units of conflict, and synchronizes **changes**, groups of register writes that the relay accepts or rejects together.

## Registers

| Entity | Registers |
| --- | --- |
| Note | `title`, `type` and `mime` together, `content` (the blob and its chunks on the relay), `extractedText`, `protection`, `scopes` (the scopes that hold the note), `existence` |
| Branch | `position`, `prefix`, `existence`. The note and the parent identify the branch, so they never change. |
| Attribute (label or relation) | `value`, `position`, `existence`. The type, the name and whether it is inheritable never change: a new one of these is a deletion and a creation. |
| Attachment | `title`, `role` and `mime` together, `content`, `extractedText`, `protection`, `position`, `scheduledErasure` (when it was found to be unused), `existence`. The owner, a note or a revision, never changes. |
| Synced option | `value`. Device options never leave the device. |
| ETAPI token | `name`, `tokenHash`, `existence` |
| Revision | `description`, `title`, `content`, `protection`, `existence`. Only the description is edited. The title and the content change only when the note is protected or unprotected. |
| Notification | One register for each generation, its marks and its private text, all written once, and the dismissed generation of each notification. See <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>. |
| Record of a notification channel | `content` |

A blob has no registers, as it never changes. It belongs to the `content` registers that name it. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.

The list of recent notes isn't synchronized, as today.

A new title on one device and new content on another are then two writes to different registers, and don't conflict.

State that belongs to a device or a user, such as whether a branch is expanded, isn't a register of the entity. It stays on the device, or becomes a register of the user.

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

### Protection

The title and the content of a protected note are encrypted with the key of protected notes. A change of `protection` therefore also writes `title`, `content` and `extractedText`, encrypted again, in the same change. Otherwise, another device could receive a title encrypted with one key and content with another.

Protecting a note also protects its attachments and its revisions, so the change writes the same registers of each of them too, and every new blob is uploaded before it. This is a large change, which needs progress in the interface.

### Extracted text

The text extracted from a file, by OCR or from a document, is the `extractedText` register of the note or the attachment that holds the file. In v1, it belongs to the blob, and `putBlobEntityChange()` records the blob again when its text is filled in. In Sync v2, the text synchronizes without an upload of the file.

*   **It isn't a register of the blob.** The name of such a register would be made from a hash of the content, and would reveal to somebody who holds the name key whether the document contains a known file. A register of the note also follows the note to its scopes.
*   **The value holds the `blobId` of the file it was extracted from.** If the file was replaced in the meantime, a device ignores the text, and extracts it again.
*   **The database stays as it is.** A device stores the text in `blobs.textRepresentation`, and writes the register of every note and attachment that has this blob.
*   **A revision has no such register**, as search doesn't read the text of revisions.
*   **It is encrypted with the key of protected notes** when the note is protected, like the content.

## Register keys

The key of a register is `HMAC(nameKey, "note:abc123/title")`. It is a name, not a key that encrypts something, and never changes. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. The relay can compare keys, but can't tell which entity or field they name.

## Changes

A change is a group of register writes that must succeed or fail together. Creating a note, for example, writes the note, its branch and its attributes in one change.

```
{
    deviceId, clientChangeId, counter,
    log: the ID of the log that base and seen belong to,
    base: { registerKey → seq, or clientChangeId of an own change, it is based on },
    seen: seq,
    writes: [ registerKey, … ],
    entityHandles: [ HMAC(nameKey, entityId), … ],
    scopes: [ scopeId, … ],
    changeKeys: [ { scopeId → { generation, change key encrypted with the scope key } }, … ],
    segments: [ { registerKey, changeKey: index in changeKeys, chunks: [ chunkId, … ], nonce, ciphertext }, … ],
    checks: { scopeId → { log, state }, the hashes of the device at seen },
    recovers: { registerKey → { log, seq } }, only for writes that a restored relay lost,
    dataVersion, minReaderVersion,
    signature
}
```

*   `counter` grows with each change that the device sends. It stops the relay from sending an old change again as a new one. See _Checking each change_ in <a class="reference-link" href="Checks.md">Checks</a>.
*   `log` is the ID of the log in which the numbers of `base` and `seen` were given. The relay refuses a change that names another log than its current one. The device then connects again, adapts the change, and sends it again. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.
*   `base` holds, for each register the change writes, the head that the device knew. It also holds the registers that the change reads, which means that it depends on them without writing them. See [What a change reads](#what-a-change-reads) below. If the device itself wrote the register in a change that isn't accepted yet, the entry names that change instead. See [Changes that wait in the outbox](#changes-that-wait-in-the-outbox) below.
*   `seen` is the cursor of the device when it made the change: the last sequence number it had applied. For a change in several scopes, it is the lowest of their cursors. It tells the relay which changes the device didn't know about. See <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   `segments` holds one encrypted value for each write. `changeKeys` holds the keys that open them: one for each note that the change writes, encrypted for each scope that holds the note. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
*   `entityHandles` lets the relay know to which entity the writes belong, for <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
*   `chunks` lists the chunks that the value of the segment needs, which only a `content` register has. The relay accepts the change only when all of them are stored.
*   `recovers` names the position that a write had before the relay was restored from a backup, so that several devices can bring back the same write. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.
*   `dataVersion` is the number of the last data migration that the device has run. A device with a newer one migrates the values that it receives. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.
*   `minReaderVersion` is the oldest version of Trilium that can apply the change. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.
*   `checks` lets the other devices compare the log and the data of this device with their own. See <a class="reference-link" href="Checks.md">Checks</a>.
*   `signature` is made with the key of the device over the metadata, without `changeKeys`, and the hash of each segment with its `chunks`, so the relay and the other devices know who made the change.

A register write always holds the whole new value, never a difference. The latest write of a register is therefore its current value, which makes <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a> possible without reading the content.

### What a change reads

A change reads the `existence` of everything that must not be deleted for the change to make sense:

| The change writes | It reads the `existence` of |
| --- | --- |
| Any register of an entity | That entity |
| An attribute, an attachment or a revision | The note it belongs to |
| A new relation, or a new target of a relation | The target note as well, if the device holds it |
| A branch: a new note, a clone, a move or a new position | The note and its parent. For a move, the new parent. |

A change that adds an entity to a note, such as a child, an attribute or an attachment, also reads the `scopes` of that note. See <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.

A change that writes the title, the content or the extracted text of a note, a revision or an attachment, also a new one, reads the `protection` of the note. Otherwise, it could add readable text to a note that another device protected in the meantime.

A register that the change also writes isn't a read: a deletion writes the `existence` of the note, and a new note writes its own.

Reads protect an edit in both orders. If the deletion is accepted first, the edit is rejected, because its base is old. If the edit is accepted first, the deletion is rejected, because the device that deleted the note hadn't seen the edit. See the examples in <a class="reference-link" href="Examples.md">Examples</a>.

### Why one segment for each write

With one ciphertext for the whole change, the relay couldn't drop an old value while another value of the same change is still current. A change that wrote a title and the content, followed by a change of the title only, would keep the old title on the relay until the content is written again. With segments, the relay drops the segment of the old title. The same applies to chunks: if one list named the chunks of the whole change, a title that is still current would keep the chunks of an old content. The signature covers the hashes of the segments, so the rest of the change can still be verified.

## On a replica

*   **Writing.** The layer that saves entities compares the old and the new row, and writes one change with the registers that differ into an outbox, in the same transaction as the entity.
*   **A protected title is compared decrypted.** `getPojoToSave()` encrypts the title again at each save, with a new random IV, so the stored title differs even if the user only edited the content. If the decrypted title is the same, the old ciphertext must be kept. Otherwise, every save of a protected note would write `title`, and conflict with a new title on another device.
*   **A transaction is one change.** Everything saved in one transaction goes into the same change. `moveBranchToNote()` saves the new branch and deletes the old one separately, and a script can call it without a transaction, so it must open one of its own.
*   **A table of registers.** The device keeps the head of each register and two hashes, from which it takes the base of a change and computes the checks. See <a class="reference-link" href="Checks.md">Checks</a>.
*   **The outbox keeps the base values.** Each pending write stores the value it replaced, not only the sequence number it is based on. The database already holds the local edit, so a merge after a rejection needs the base from the outbox.
*   **The outbox keeps its base blobs.** `deleteBlobIfNotUsed()` deletes a blob once no note, attachment or revision refers to it, which happens to the old content as soon as a note is saved. It must also count the base blobs of the outbox, or a merge of content after a rejection has no base.
*   **A pending write isn't overwritten.** If an accepted change writes a register that also has a write in the outbox, the device keeps the local value in the database, and stores the accepted value and its sequence number in the outbox, for the merge.
*   **Applying.** A replica checks accepted changes and applies them in the order of the relay, without writing changes of its own, and emits the same `ENTITY_CHANGE_SYNCED` and `ENTITY_DELETE_SYNCED` events as today. Froca and the interface stay as they are.
*   **Applying verifies, but decides nothing.** The device first checks that the relay was right to accept the change, as described in <a class="reference-link" href="Checks.md">Checks</a>. Apart from pending writes, it then writes the values in order. Every rule that merges or chooses a value runs before a change is accepted, so devices with different versions can't disagree.

## Changes that wait in the outbox

A device keeps working while its changes wait, offline or for the answer of the relay. A later change can then depend on an earlier one that has no sequence number yet: a second edit of the same title, a label on a note created offline, or a second move, as every move writes `tree`.

### A base without a sequence number

An entry of `base` is one of these:

*   **A sequence number**, if the last write of the register that the device knows is accepted.
*   **The `clientChangeId` of a change of the same device**, if that change wrote the register and is still waiting.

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