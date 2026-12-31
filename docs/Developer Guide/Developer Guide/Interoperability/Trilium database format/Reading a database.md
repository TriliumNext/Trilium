# Reading a database
To read a Trilium document, open its database read-only, follow the branches from the note `root`, and decode the content of each note according to its type.

## Before you read

A reader needs an SQLite library, and AES and scrypt for the protected notes, but no part of Trilium. The statements on this page can be used as they are, with SQLite 3.8.3 or later.

1.  Open the database [read-only](Database%20file.md?bookmark=opening-the-database), or work on a [copy](Database%20file.md?bookmark=backups-and-copies). Trilium can be running.
2.  Start a read transaction, and read everything in it, including the version. Otherwise, a change by Trilium in the meantime can mix two states.
3.  Check the version:
    
    ```sql
    SELECT name, value FROM options WHERE name IN ('dbVersion', 'initialized', 'zoomFactor');
    ```
    
    `dbVersion` must be [a version that the reader supports](../Trilium%20database%20format.md?bookmark=versions). `initialized` must be `true`, or the option `zoomFactor` must exist, which Trilium creates only when it opens a database after the setup. Otherwise, [the setup isn't finished](Database%20file.md?bookmark=recognizing-a-trilium-database), and the notes can be incomplete.

Ignore every row whose `isDeleted` is `1`, in all tables. These are [deleted rows](Deleting%20and%20erasing.md), and Trilium erases most of them later.

## Reading the tree

Start from the note `root`, and follow the [branches](Notes%20and%20branches.md?bookmark=the-tree). This statement lists the [visible tree](Built-in%20notes.md), with a row for each path, in the order in which Trilium shows it. It leaves out the note `_hidden`, which contains the [built-in notes](Built-in%20notes.md) of Trilium and [some notes of the user](Built-in%20notes.md?bookmark=user-data-in-built-in-notes):

```sql
WITH RECURSIVE tree (noteId, path, titles, sortKey) AS (
    SELECT 'root', 'root', '', ''
    UNION ALL
    SELECT notes.noteId,
           tree.path || '/' || notes.noteId,
           tree.titles || '/' || CASE WHEN notes.isProtected = 1 THEN '[protected]' ELSE notes.title END,
           tree.sortKey || '/' || (branches.notePosition >= 0)
               || printf('%019d', branches.notePosition & 9223372036854775807)
               || branches.utcDateModified || (branches.rowid >= 0)
               || printf('%019d', branches.rowid & 9223372036854775807)
    FROM tree
    JOIN branches ON branches.parentNoteId = tree.noteId AND +branches.isDeleted = 0
    JOIN notes ON notes.noteId = branches.noteId AND +notes.isDeleted = 0
    WHERE notes.noteId <> '_hidden'
      AND instr('/' || tree.path || '/', '/' || notes.noteId || '/') = 0
)
SELECT path, titles FROM tree ORDER BY sortKey;
```

*   `titles` has the titles without the [prefix](Notes%20and%20branches.md?bookmark=the-branches-table) that Trilium shows before them.
*   A cloned note appears once for each of its paths, with everything below it. When cloned notes are below other cloned notes, a document can have many more paths than notes. To export each note only once, use the next statement instead.
*   `sortKey` is text, so each position and each `rowid` becomes 20 digits. The first digit is `0` for a negative number and `1` for any other. The other 19 digits keep the order within these two groups. For example, the position `0` becomes `10000000000000000000`. As plain text, `10` would come before `9`, and negative numbers would be in the wrong order.
*   Two siblings can have the same position. The date and the `rowid` in `sortKey` then give the [order that Trilium uses](Notes%20and%20branches.md?bookmark=the-order-of-children). They also make each key unique, so the notes below one sibling don't mix with the notes below the other.
*   The condition with `instr` stops at a note that is already on the path. A correct database has no such cycle.
*   To list one note and everything below it, replace the two `'root'` in the first `SELECT` with its ID.
*   The user can put a built-in note into the visible tree, where a reader [recognizes it by its ID](Built-in%20notes.md?bookmark=what-a-reader-still-needs).

This statement lists each note of the visible tree only once. `UNION` leaves out the notes that are already in the result. To keep all the parents of a cloned note, an export also needs the live rows of `branches`:

```sql
WITH RECURSIVE visible (noteId) AS (
    SELECT 'root'
    UNION
    SELECT branches.noteId
    FROM visible
    JOIN branches ON branches.parentNoteId = visible.noteId AND +branches.isDeleted = 0
    JOIN notes ON notes.noteId = branches.noteId AND +notes.isDeleted = 0
    WHERE notes.noteId <> '_hidden'
)
SELECT noteId FROM visible;
```

These are the children of one note:

```sql
SELECT notes.noteId, branches.prefix, notes.title, notes.isProtected
FROM branches
JOIN notes ON notes.noteId = branches.noteId
WHERE branches.parentNoteId = :noteId AND +branches.isDeleted = 0 AND +notes.isDeleted = 0
ORDER BY branches.notePosition, branches.utcDateModified, branches.rowid;
```

When `isProtected` is `1`, the title is [encrypted](Protected%20notes.md?bookmark=reading-a-protected-row).

### Index selection in large documents

Up to version 249, the tables `notes`, `branches`, `attributes` and `attachments` have an index on `isDeleted`. The `+` before `isDeleted`, as in `+branches.isDeleted = 0`, keeps SQLite from using it. In a comparison with a number, it doesn't change the result. When SQLite chooses this index, it reads all the live rows of the table once for every note. In a test document with 2,000 notes in a random tree, the statement for the tree took 5.2 seconds without the `+`, and 0.02 seconds with it, with SQLite 3.50.4.

This happens in a database without the table `sqlite_stat1`, in which SQLite keeps its statistics. Trilium doesn't create this table before it has run for an hour, so a new document doesn't have it, nor does a device that just downloaded the document from its synchronization server. Write the `+` in your own statements too, when they follow the branches from note to note, or when they look for the rows of a single note.

Since version 250, these [indexes](Tables.md?bookmark=indexes) contain only the deleted rows, so SQLite can't choose them for `isDeleted = 0`. The `+` is then unnecessary, but harmless. The statements on these pages keep it for databases of version 249.

## Reading the content

The same steps apply to a note, an attachment and a revision:

```mermaid
flowchart TD
    row["The row: type, mime, isProtected, blobId"] --> blob["Read content from blobs, as bytes"]
    blob --> missing{"No bytes, and the blobId<br/>isn't that of empty content?"}
    missing -- yes --> stop["The content is missing on this device"]
    missing -- no --> protected{"isProtected = 1?"}
    protected -- yes --> decrypt["Decrypt with the data key"]
    protected -- no --> text{"Text type or<br/>text MIME type?"}
    decrypt --> text
    text -- yes --> utf["Decode as UTF-8"]
    text -- no --> binary["Keep the bytes"]
    utf --> format["Read the format of the note type"]
    binary --> format
```

1.  Find the row in `blobs` through the `blobId`, and take its `content` [as bytes](Content%20storage.md?bookmark=storage-classes-of-content).
2.  When there are no bytes, the note is empty only if its `blobId` is `z4PhNX7vuL3xVChQ1m2A`, the ID of [empty content](Content%20storage.md?bookmark=empty-and-missing-content). Otherwise, this device doesn't have the content.
3.  If the row is protected, [decrypt](Protected%20notes.md?bookmark=reading-a-protected-row) the bytes, and the title.
4.  Decide whether the result is [text or binary](Content%20storage.md?bookmark=text-and-binary-content) from the type and the MIME type.
5.  Read the format. The page [Note types](Note%20types.md) names it for each type and MIME type. For the plain text of a text note, see [Converting a note to text](Note%20types/Text%20notes.md?bookmark=converting-a-note-to-text).

For a note whose content is text and which isn't protected, one statement is enough:

```sql
SELECT notes.title, notes.type, notes.mime, notes.isProtected, notes.blobId,
       CAST(blobs.content AS TEXT) AS content
FROM notes
LEFT JOIN blobs ON blobs.blobId = notes.blobId
WHERE notes.noteId = :noteId AND notes.isDeleted = 0;
```

If there is no row, no live note has this ID. If `content` is `NULL` or empty, compare the `blobId` with the ID of empty content, as in step 2.

Even when a program doesn't support a format, it can keep the content as a file.

### File names

Use the title of the note as the file name, and replace the characters that the file system doesn't allow. If the title is empty, use the note ID. If the name is already in use, add the note ID before the extension, as in `Plan-aBcDeFgHiJkL.pdf`. When the user downloads a note, Trilium adds one of these extensions, unless the title already ends with it, so do the same:

| Note | Extension |
| --- | --- |
| Text | `.html` |
| Markdown | `.md` |
| Code | The extension of the [MIME type](Note%20types/Code%20notes.md?bookmark=known-mime-types), such as `.py`. If that list has no extension for the MIME type, Trilium adds none. |
| Canvas | `.excalidraw` |
| Handwriting | `.triliumink` |
| Mermaid diagram | `.mermaid` |
| Mind map | `.triliummind` |
| Relation map | `.triliumrelmap` |
| Spreadsheet | `.triliumsheet` |
| AI chat | `.triliumchat` |
| Plugin note | The first extension in the [manifest](Note%20types/Other%20note%20types.md?bookmark=plugins) of the plugin |
| File, image, and every attachment | An extension that [belongs to the MIME type](Note%20types/Files%20and%20images.md?bookmark=the-name-of-a-file) |

The types without content of their own, such as collections, saved searches and web views, have no file.

When a program writes the stored content into a file with the extension `.excalidraw`, `.triliumink`, `.mermaid`, `.triliummind`, `.triliumrelmap`, `.triliumsheet` or `.triliumchat`, the user can import it as a note of the same type, but without its attachments. For a canvas, the import option that starts with _Import recognized code files_ must be on, as it is by default. Otherwise, the drawing becomes a file note. The files in a ZIP export have [other names](../Trilium%20ZIP%20export%20format/Archive%20layout.md?bookmark=how-trilium-names-the-files), for example with `.json` for a canvas.

## Reading attributes, attachments and revisions

These are the attributes that a note has itself, in the order in which Trilium shows them:

```sql
SELECT type, name, value, isInheritable
FROM attributes
WHERE noteId = :noteId AND +isDeleted = 0
ORDER BY position;
```

When several of them have the same name, the first one in this list isn't always the one that counts: see [Several attributes with the same name](Attributes.md?bookmark=several-attributes-with-the-same-name). To know every attribute that applies to a note, a reader also has to compute the [inheritance](Attributes.md?bookmark=inheritance).

These are the attachments of a note, without the [headings cache](Note%20types/Files%20and%20images.md?bookmark=the-headings-cache), which Trilium can create again:

```sql
SELECT attachmentId, role, mime, title, isProtected, blobId
FROM attachments
WHERE ownerId = :noteId AND +isDeleted = 0 AND role <> 'tocCache'
ORDER BY position;
```

These are the earlier versions of a note, from the oldest to the latest. The current version isn't among them:

```sql
SELECT revisionId, type, mime, title, description, isProtected, blobId, dateLastEdited
FROM revisions
WHERE noteId = :noteId
ORDER BY utcDateCreated;
```

The table `revisions` has no column `isDeleted`, so it also contains the revisions of deleted notes. A reader ignores them together with their note.

To read the attachments of a revision, run the statement for attachments with the `revisionId` in place of the note ID. Two kinds of revisions can also refer to the [attachments of the note itself](Content%20storage.md?bookmark=attachments-in-revisions): the ones from before v0.108.0, and those of an AI chat, in the field `attachmentId`.

## Links between notes

The content of a note refers to other notes, attachments and images through their IDs. [Links and embeds](Note%20types/Links%20and%20embeds.md) lists all the forms. When you export notes to files, replace these references with your own, because a note ID means nothing outside the database.

The relations with the names `internalLink`, `imageLink`, `includeNoteLink` and `relationMapLink` repeat most of these references. This statement finds the notes that refer to a note, without reading any content:

```sql
SELECT DISTINCT attributes.name, notes.noteId, notes.title, notes.isProtected
FROM attributes
JOIN notes ON notes.noteId = attributes.noteId
WHERE attributes.type = 'relation' AND attributes.value = :noteId
  AND +attributes.isDeleted = 0 AND +notes.isDeleted = 0
  AND attributes.name IN ('internalLink', 'imageLink', 'includeNoteLink', 'relationMapLink');
```

Without the last condition, the result has all relations to the note, such as `~template` and the relations that the user defined. The four relations can be [out of date](Note%20types/Links%20and%20embeds.md?bookmark=what-a-writer-does), for example after a script or another program changed the content.

## Problems in the data

Trilium [repairs](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) many problems itself, but a reader can open a database before Trilium has done this. The reader must not stop because of one row:

| Problem | What a reader does |
| --- | --- |
| The note of a branch, an attribute, an attachment or a revision doesn't exist. | It ignores the row. |
| The target of a relation doesn't exist or is deleted. | It ignores the relation. A target whose ID starts with `_help` is an exception: it is a page of the [in-app help](Built-in%20notes.md?bookmark=notes-that-are-not-in-the-database), which isn't in the database. |
| A live note has no live branch, or none of its parents is live. | It reads the note without a parent, so that the note isn't lost. |
| A note names a blob that doesn't exist. | It reports the content as missing, unless the `blobId` is the ID of empty content. |
| The checksum of an encrypted value doesn't match. | It reports the value as damaged. |
| A type, a role, a label or a field in JSON is unknown. | It ignores the value, or passes it on unchanged. |
| The content of a picture or of a file is Base64 text. | Another program probably stored it in this form by mistake. If the decoded bytes start with the signature of the MIME type, such as `89 50 4E 47` for `image/png`, the reader can show them. A program that converts or preserves the note also keeps the original bytes, because the text can be intentional. |

This statement finds the live notes that no path from `root` reaches. A correct database gives no rows:

```sql
WITH RECURSIVE reached (noteId) AS (
    SELECT 'root'
    UNION
    SELECT branches.noteId
    FROM reached
    JOIN branches ON branches.parentNoteId = reached.noteId AND +branches.isDeleted = 0
    JOIN notes ON notes.noteId = branches.noteId AND +notes.isDeleted = 0
)
SELECT noteId, title FROM notes
WHERE isDeleted = 0 AND noteId NOT IN (SELECT noteId FROM reached);
```

## Preserving a document

A Trilium document is one file in an open format. SQLite is in the public domain, its [file format](https://www.sqlite.org/fileformat2.html) is documented, and these pages describe the rest. The content of notes is mostly in formats with their own public specifications: HTML, Markdown, SVG, PNG, PDF and JSON. To keep a document readable for a long time:

1.  **Make a complete copy** in one file, with [`VACUUM INTO`](Database%20file.md?bookmark=backups-and-copies), which needs SQLite 3.27.0 or later and doesn't work inside a transaction. If the document synchronizes, let Trilium finish its synchronization first. Check the copy with `PRAGMA integrity_check`, which returns `ok`.
2.  **Check for missing content**, which `PRAGMA integrity_check` doesn't find. In the copy, the option `syncIncomplete` must be `false`. With `true`, the synchronization isn't finished, and rows can be missing. This statement finds every note, attachment and revision whose content isn't in the copy, including the deleted ones. In a complete copy, it returns no rows:
    
    ```sql
    WITH rows_with_content (tableName, id, blobId) AS (
        SELECT 'notes', noteId, blobId FROM notes
        UNION ALL SELECT 'attachments', attachmentId, blobId FROM attachments
        UNION ALL SELECT 'revisions', revisionId, blobId FROM revisions
    )
    SELECT CASE WHEN blobs.content IS NULL THEN 'missing blob' ELSE 'not downloaded' END AS problem,
           r.tableName, r.id, r.blobId
    FROM rows_with_content AS r
    LEFT JOIN blobs ON blobs.blobId = r.blobId
    WHERE blobs.content IS NULL
       OR (length(CAST(blobs.content AS BLOB)) = 0 AND r.blobId <> 'z4PhNX7vuL3xVChQ1m2A');
    ```
    
    *   `not downloaded`: The device didn't have this content when the copy was made. What helps depends on the option [`syncMaxBlobContentSize`](Option%20reference.md?bookmark=synchronization):
        *   With `0`, Trilium downloads content above 32 KiB after the rows. Let Trilium finish the download, make another copy, and run the statement again. If the device no longer synchronizes, look for the content in the document of another device.
        *   With a limit in bytes, such as `20971520`, Trilium downloads the content of a larger note only when the user opens the note, and it never downloads larger attachments and revisions. Make the copy on a device without a limit, such as the synchronization server, and run the statement again.
    *   `missing blob`: The row in `blobs` doesn't exist, or its content is `NULL`. Look for the content in the document of another device or in a backup. If the `blobId` is `z4PhNX7vuL3xVChQ1m2A`, the content was empty and nothing is lost. [Write this blob](Content%20storage.md?bookmark=writing-content) into the copy, or replace its `NULL` with an empty text, because Trilium otherwise [writes `{}`](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) into some of the empty notes, such as a canvas.
    
    The statement can't find a note whose row is missing. This is possible even when `syncIncomplete` is `false`. On a synchronization server, the option stays `false` while another device is still sending its rows. A device that stopped in the middle of a synchronization gets this value when the user removes the server and then presses _Mark as not syncing_ in the settings. In both cases, make the copy on a device that finished its synchronization.
3.  **Keep the password** with the copy, or remove the protection of the notes in Trilium first. Nothing else opens a protected note: there is no second key, and [resetting the password](Protected%20notes.md?bookmark=resetting-the-password) doesn't bring the notes back.
4.  **Keep these pages** with the copy, together with the pages of the note types that the document uses.
5.  **Keep what isn't in the database.** Images and pages from the web that a note only links to, the files of the [data directory](Database%20file.md?bookmark=the-data-directory), and the in-app help of Trilium aren't part of the document.
6.  **Keep an export too.** Trilium exports notes as HTML or Markdown files, which open without any special program: see <a class="reference-link" href="../Trilium%20ZIP%20export%20format.md">Trilium ZIP export format</a>. The export doesn't have everything that is in the database, such as the revisions, so it is an addition to the copy and not a replacement.

A copy also has secrets that are of no use to a reader. Remove them [before you give the copy to somebody else](Database%20file.md?bookmark=giving-a-copy-to-somebody-else).

The formats that only one program can read are the ones at risk: the drawings, mind maps and spreadsheets in JSON. Trilium also stores a [picture](Note%20types.md?bookmark=pictures-of-notes) of most drawings and mind maps, as SVG. A reader that can't draw the note itself can show this picture. The picture of a spreadsheet doesn't show its cells, so keep an export of the sheets too.