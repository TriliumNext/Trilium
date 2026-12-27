# Deleting and erasing
Trilium removes data in two stages. A _deleted_ row stays in its table, with `isDeleted` set to `1`, and can come back. An _erased_ row is no longer in its table, and can't come back.

```mermaid
stateDiagram-v2
    [*] --> Live
    Live --> Deleted: delete
    Deleted --> Live: restore
    Deleted --> Erased: after 7 days, or at once
    Live --> Erased: revisions, unused attachments
    Erased --> [*]
```

Notes, branches and attributes always go through the deleted stage. Trilium erases them 7 days after the deletion, counted from the `utcDateModified` of the row. Revisions have no `isDeleted` column, so removing one erases it. An attachment that its note no longer uses is erased without the deleted stage, 30 days after Trilium noticed that. Both periods are defaults of [options](Options.md), and the user can also erase at once. The mobile app and the standalone version erase neither deleted rows nor unused attachments by themselves, so a database can have such rows of any age.

| Table | Deleted rows | Erased after |
| --- | --- | --- |
| `notes`, `branches`, `attributes`, `attachments` | `isDeleted` is `1` | `eraseEntitiesAfterTimeInSeconds`, 604800 by default |
| `attachments` that are [no longer used](Content%20storage.md?bookmark=attachments-that-are-no-longer-used) | Stay live, with a date in `utcDateScheduledForErasureSince` | `eraseUnusedAttachmentsAfterSeconds`, 2592000 by default. If the attachment was deleted in the meantime, the period that ends first counts. |
| `revisions` | None | When the user removes the revision, when the note has [too many](Content%20storage.md?bookmark=when-trilium-creates-revisions), or together with the note |
| `etapi_tokens` | `isDeleted` is `1` | Never |
| `options` | None | Never |
| `blobs` | None | When no row refers to the blob anymore. Its entity change is removed as well: see [Unused blobs](Content%20storage.md?bookmark=unused-blobs). |

## Reading deleted rows

A reader that wants what the user sees must ignore every row whose `isDeleted` is `1`. It must not use `deleteId` for this decision: a row that was deleted and then restored still has its old `deleteId`.

The revisions of a deleted note, and the attachments of these revisions, have no mark of their own. A reader must therefore ignore them when the note is deleted.

Until a deleted note is erased, its title, its content, its attributes, its attachments and its revisions are still in the database, so a recovery program can restore them. There are two exceptions:

*   Content that is [missing on this device](Content%20storage.md?bookmark=empty-and-missing-content).
*   Attachments that the note [no longer used](Content%20storage.md?bookmark=attachments-that-are-no-longer-used) before it was deleted. The deletion doesn't change their `utcDateScheduledForErasureSince`, so Trilium can erase them before the note. With the default periods, a file that was removed from the content on December 1 is erased on December 31, even if the user deleted the note on December 30. A revision of the note can still have a copy of the file.

The modification dates of the row are the time of the deletion, so the time of the last edit isn't in the row anymore. The `utcDateModified` of the blob isn't a reliable replacement. It usually shows when Trilium stored this content, or when the original of an [imported note](Notes%20and%20branches.md?bookmark=adding-a-note) last changed. However, several rows can share the blob. Its date is then from the first one that had this content, until the import of another note with the same content replaces it for all of them. A program should show this date only as an estimate.

The rows that were deleted together have the same `deleteId`. Only the three [fixed values](Values.md?bookmark=identifiers) that the check of the database writes don't connect rows. The `deleteId` is `NULL` in an attribute or an attachment that was deleted on its own, and in the old branch of a note that was moved. When the user deletes one of several branches of a note, this branch has a `deleteId`, although the note stays live.

Each deleted row has its own `isProtected`. When a note was protected after one of its attachments was deleted, this attachment stays unencrypted until it is erased.

## Deleting a note

A note can have several [branches](Notes%20and%20branches.md?bookmark=the-branches-table). When the user deletes the note in the tree, only the branch that the user sees there is deleted. The note itself is deleted with its last branch. The branches under `_share` and `_lbBookmarks` don't count: they mark a note as shared or bookmarked, and don't keep the note live.

To delete a branch:

1.  Choose a `deleteId`: 10 random characters. Use it for every row of this deletion.
2.  [Mark the branch as deleted](#marking-a-row-as-deleted).
3.  If the note still has a live branch whose parent is neither `_share` nor `_lbBookmarks`, stop. The note stays.
4.  Mark the remaining branches of the note, the ones under `_share` and `_lbBookmarks`, as deleted.
5.  Delete each live branch that leads from the note to a child in the same way, from step 2 on, with the same `deleteId`. A child that has another branch stays live.
6.  Mark these rows as deleted, if they are live: the attributes of the note, the relations of other notes that point to it, and its attachments. A row that was already deleted keeps its `deleteId`, so that it doesn't come back when the note is restored.
7.  Mark the note as deleted.

To delete a note completely, do this for each of its branches, with the same `deleteId`.

Deleting a note doesn't change its revisions. They have no `isDeleted` column, and they are erased together with the note.

The notes `root` and `_hidden`, and the other [built-in notes](Built-in%20notes.md), must not be deleted. The exceptions are three [task states](Built-in%20notes.md?bookmark=task-states).

### Marking a row as deleted

*   Set `isDeleted` to `1` and `utcDateModified` to the current time. If the table has a `dateModified` column, set it too.
*   When a note has several attributes with the same type and name, give each of them another date, at least one millisecond apart, in the [order that decides which one applies](Attributes.md?bookmark=several-attributes-with-the-same-name). A restored note needs this order.
*   Set `deleteId` to the value that you chose for the whole deletion. For an attribute or an attachment that is removed on its own, and for the old branch of a moved note, it is `NULL`.
*   Leave the other columns as they are. The note keeps its `blobId`, and its blob stays.
*   Write the [entity change](Entity%20changes.md?bookmark=removed-rows).

## Restoring a note

Restoring a note makes the rows that were deleted together with it live again. They have the same `deleteId` as the note. Trilium can't restore a note without a `deleteId`. Restore the rows in this order:

1.  The branches of the note whose parent is live. If there are none, or only ones under `_share` and `_lbBookmarks`, add a new branch under a live note of your choice.
2.  The note.
3.  Its labels and its attachments.
4.  The branches that lead to its children. What happens to a child depends on its own row:
    *   A child that is deleted and has the same `deleteId` is restored in the same way, from step 2.
    *   A child that is live, because it has another branch, only gets this branch back.
    *   A child that was deleted in another operation stays deleted, and so does its branch.
5.  At the end, the relations of all the restored notes, and the relations of other notes that point to them. Leave a relation deleted when its target, or the note that has it, isn't live now. A page of the [in-app help](Built-in%20notes.md?bookmark=notes-that-are-not-in-the-database), whose ID starts with `_help`, counts as live.

To make a row live, set `isDeleted` to `0` and `utcDateModified` to the current time. If the table has a `dateModified` column, set it too. Leave the other columns as they are, so a branch gets its old position back, even if another child has the same one now. The `deleteId` can stay too. Then write the entity change of the row. When a note has several attributes with the same type and name, give them new dates in the order of the old ones, at least one millisecond apart, because [which one applies](Attributes.md?bookmark=several-attributes-with-the-same-name) depends on the date. If two old dates are the same, use the order of the `rowid`.

## Erasing

Erasing a row deletes it from its table, marks its entity change, and removes its content when no other row needs it:

1.  Delete the row with `DELETE`.
2.  Write its entity change again, with the same `hash`, with `isErased` set to `1`, and with the current time:
    
    ```sql
    INSERT OR REPLACE INTO entity_changes
        (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
    SELECT entityName, entityId, hash, 1, :random12, 'NA', :instanceId, isSynced, :utcNow
    FROM entity_changes
    WHERE entityName = :table AND entityId = :key;
    ```
    
    The new row gets a higher `id`, which synchronization needs. For `:random12` and `:instanceId`, see [Writing an entity change](Entity%20changes.md?bookmark=writing-an-entity-change).
3.  If the row was a note, a revision or an attachment, remove its [blob](Content%20storage.md?bookmark=unused-blobs), unless another row refers to it. The content stays in the database until then. When you erase several rows, do this once at the end, for all unused blobs.

Erase only a note that is already deleted. To remove a live note at once, [delete it](#deleting-a-note) first. When you erase a note, also erase the branches whose `noteId` is the note, its attributes, its attachments and its revisions, together with the attachments of the revisions. The branches that lead from the note to its children stay as deleted rows, and so do the deleted notes below it. Trilium erases them later, when their own period ends.

The entity change of an erased row must stay in the database. Without it, another device that still has the row sends it back. Also, never give the ID of an erased row to a new one, because Trilium removes a row whose entity change is marked as erased. Only a branch can need the same ID again, because its ID isn't random: see [Moving and cloning a note](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note).

After an erasure, some rows can refer to a row that is gone:

*   When Trilium erases a revision, the attachments of the revision stay live until the next [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs), which deletes them.
*   A deleted branch or relation can name an erased note.

A reader must therefore expect a live attachment whose `ownerId` matches neither a note nor a revision, and must ignore it.

> [!NOTE]
> The bytes of deleted content can remain in the free pages of the SQLite file until SQLite uses the pages again, or until a `VACUUM`. To overwrite them at once, a program turns on `PRAGMA secure_delete` before it deletes the rows. For a database that somebody else gets, see [Giving a copy to somebody else](Database%20file.md?bookmark=giving-a-copy-to-somebody-else).