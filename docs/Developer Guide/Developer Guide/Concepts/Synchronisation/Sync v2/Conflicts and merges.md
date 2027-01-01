# Conflicts and merges
A conflict in Sync v2 is found by the relay and settled by the device that caused it, before its change is accepted. What was accepted is never undone.

## Accepting and rejecting

The relay keeps a table of heads: for each register key, the sequence number of its last accepted write. When a device pushes a change:

1.  If every entry of `base` equals the head of its register, the relay accepts the whole change, gives it the next sequence number, updates the heads and sends the change to the other devices.
2.  If any entry is older, the relay rejects the whole change and answers with the current heads.

After a rejection, the device fetches the changes it missed. For each register in conflict it has three versions: the one its change was based on, the accepted one and its own. It merges them, and pushes the result based on the new heads.

## Consequences

*   **One device runs each merge.** The merge doesn't have to give the same result on every device or version of Trilium, so merge code can change freely.
*   **Applying stays trivial.** A device writes accepted changes in their order.
*   **The clock doesn't decide.** Dates are only shown.
*   **A hash of the log checks for corruption.** The relay keeps a running hash of the accepted changes, and a device can compare the state it built at any point. A difference is a bug or damaged data, not something to repair in a loop.

## Merges for each kind of register

| Register | Merge |
| --- | --- |
| Simple values, such as a title or a label value | The accepted value wins. The device can tell the user. |
| `existence` against an edit | The device that edited a deleted entity decides whether to restore it or drop the edit, and tells the user. |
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

A protected or private note can only be merged while its key is available. Otherwise, both versions are kept.

## The note tree

### Positions

A branch gets a fractional position, a string key between those of its neighbors. Inserting or moving a note writes the `placement` register of that branch only, so concurrent inserts don't conflict. `note_reordering`, which writes the positions of all children, goes away.

### Cycles

Moving a note under another and moving the other under the first write different registers, so the heads alone would accept both and create a cycle. Every change of `placement` therefore also writes one register for the whole document, `tree`. Moves are rare, so this costs nothing. The device whose move is rejected checks for a cycle before it pushes again.

## Livelock

Two devices that keep editing the same register can keep rejecting each other. Changes reach the other device within a second, which makes this rare. A device waits longer after each rejection, and in the worst case keeps both versions.

## Changes while offline

A device that was offline for a long time can have hundreds of changes in its outbox. It pushes them in order, and merges those that the relay rejects. The interface shows the progress.