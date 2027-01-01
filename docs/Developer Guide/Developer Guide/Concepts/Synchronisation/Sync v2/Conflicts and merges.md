# Conflicts and merges
A conflict in Sync v2 is found by the relay and settled by the device that caused it, before its change is accepted. What was accepted is never undone.

## Accepting and rejecting

The relay keeps two sequence numbers for each register key: its head, the last accepted write, and its last read, the last accepted change that had the register in its base without writing it. When a device pushes a change, the relay checks that:

1.  Every entry of `base` equals the head of its register. Otherwise, another device wrote a register that the change depends on.
2.  For every register that the change writes, the last read isn't later than `seen`. Otherwise, another device made a change that depends on the old value, and this device didn't know about it.

If both hold, the relay accepts the whole change, gives it the next sequence number, updates the heads and the last reads, and sends the change to the other devices. Otherwise, it rejects the whole change, and answers with the current heads and last reads.

After a rejection, the device fetches the changes it missed. For each register in conflict it has three versions: the one its change was based on, the accepted one and its own. It merges them, and pushes the result based on the new heads.

### Finding a conflict without reading it

The relay compares register keys and sequence numbers only. It finds a conflict without reading any value, so the same rules work in blind mode. Only the merge needs the values, and it runs on a device that holds the keys.

For example, two devices rename the same note, both based on the title at 41:

```
A: base {K: 41} ──▶ relay: heads[K] = 41, accepted as 42, heads[K] = 42 ──▶ B
B: base {K: 41} ──▶ relay: heads[K] = 42, rejected: K is at 42
```

Device B then:

1.  Decrypts change 42 with the key of its scope, and verifies the signature of device A against the list of paired devices.
2.  Takes the base value from its outbox, the accepted value from change 42, and its own value.
3.  Merges them, as described below.
4.  Encrypts the result with a new change key, and pushes it based on 42, if it differs from the accepted value.

## Consequences

*   **One device runs each merge.** The merge doesn't have to give the same result on every device or version of Trilium, so merge code can change freely.
*   **Applying stays trivial.** A device writes accepted changes in their order.
*   **The clock doesn't decide.** Dates are only shown.
*   **A hash of the log checks for corruption.** The relay keeps a running hash of the accepted changes, and a device can compare the state it built at any point. A difference is a bug or damaged data, not something to repair in a loop.

## Merges for each kind of register

| Register | Merge |
| --- | --- |
| `title` | A three-way merge by characters when the two edits don't overlap, such as a typo fixed at the end and a prefix added at the start. Otherwise the accepted title stays, the other one becomes a revision marked as a conflict, and the user is told. |
| Other simple values, such as a label value | The accepted value wins. The device can tell the user. |
| An edit of a deleted entity | The device that made the edit asks the user whether to restore the entity or drop the edit. |
| A deletion of an entity that was edited | The edit wins: the device that deleted the entity restores it, and tells the user, who can delete it again. See [Deletions](#deletions) below. |
| `content` | By note type, in the next table |

### Content

Blobs are identified by a hash of their content, so a content write names the exact version it is based on. This gives three-way merges:

| Note type | Merge |
| --- | --- |
| Code, Markdown and other plain text | diff3 by lines, then by characters inside conflicting lines |
| Text | A three-way merge of blocks, on the model of CKEditor or on the HTML tree. This is the hardest case. |
| Canvas, mind map, handwriting and other notes with JSON content | By the ID of each element. The elements of Excalidraw already have an ID and a version. |
| File, image | No merge: both versions are kept. |

When a merge can't settle a conflict, nothing is lost. The accepted version stays in the note, the other one becomes a revision marked as a conflict, and the user gets a notification to compare them.

### Deletions

Deleting a note writes only `existence` registers: those of the note, its branches, attributes and attachments, and of the notes below it. An edit writes other registers, and only reads `existence`. The heads alone would therefore accept a deletion after an edit that the deleting device never saw, and the edit would disappear with the note. The last read of `existence` prevents this, also for a new child, attribute or attachment, whose register keys the deleting device can't know.

After such a rejection, the device applies the changes it missed, and looks at what changed after `seen` in the notes that it wanted to delete:

*   **Only its own changes.** A device that edits a note and then deletes it offline pushes both, and the deletion is rejected because of the edit. The device pushes the deletion again with a new `seen`, without asking.
*   **Nothing the user would miss**, such as a new position, or a note that was moved out of the deleted subtree. The device builds the deletion again from the current tree, and pushes it without asking.
*   **An edit, or a new note, attribute or attachment.** The device drops the whole deletion, which restores the notes on it, and tells the user what changed. _Delete anyway_ makes a new deletion, which has seen the edit.

The edit wins because a deletion can be repeated with one click, and because a server or a script that deletes notes has nobody to ask.

`seen` is recorded when the change enters the outbox, not when it is pushed. A device that was offline receives the missed changes before it pushes, so a `seen` from the time of the push would claim that the user knew about them.

### Protected notes

A protected note can only be merged while the protected session is open. A device edits a protected note only in that session, but the session can end between the edit and the rejection. The change then stays in the outbox, marked as needing a merge, until the session opens again. Later changes to the same registers wait with it, and the others are pushed. A private note needs the key of its scope in the same way.

## The note tree

### Positions

A branch gets a fractional position, a string key between those of its neighbors. Inserting or moving a note writes the `placement` register of that branch only, so concurrent inserts don't conflict. `note_reordering`, which writes the positions of all children, goes away.

### Cycles

Moving a note under another and moving the other under the first write different registers, so the heads alone would accept both and create a cycle. Every change of `placement` therefore also writes one register for the whole document, `tree`. Moves are rare, so this costs nothing. The device whose move is rejected checks for a cycle before it pushes again.

## Livelock

Two devices that keep editing the same register can keep rejecting each other. Changes reach the other device within a second, which makes this rare. A device waits longer after each rejection, and in the worst case keeps both versions.

## Changes while offline

A device that was offline for a long time can have hundreds of changes in its outbox. It pushes them in order, and merges those that the relay rejects. The interface shows the progress.