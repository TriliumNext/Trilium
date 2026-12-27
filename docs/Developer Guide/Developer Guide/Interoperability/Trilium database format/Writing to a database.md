# Writing to a database
Trilium accepts rows that another program wrote, as long as they follow the same rules as its own. It [repairs](#what-trilium-checks-and-repairs) many mistakes, but some of these repairs delete rows. It doesn't repair [some other mistakes](#mistakes-that-trilium-does-not-repair), and a few of them even keep it from starting. The [example of a new note](#example-of-a-new-note) shows a complete change.

## Before you write

*   **Close Trilium.** Trilium reads the notes, the tree, the attributes and the options into memory when it starts, and normally doesn't read them again. It doesn't see what another program writes in the meantime, and it can overwrite these changes. For a server, stop the server. Close your own connection to the database before you start Trilium again.
*   **Copy the database.** Make a [backup](Database%20file.md?bookmark=backups-and-copies) before the first change.
*   **Check the version.** The option `dbVersion` must be `249`, and the [setup](Database%20file.md?bookmark=recognizing-a-trilium-database) must be finished. Don't write to a database of another version.
*   **Check that it is complete.** When the option `syncIncomplete` is `true`, this device doesn't have all the rows of its server yet. Let Trilium finish its synchronization first. Even with all the rows, the content of a note, an attachment or a revision can be missing on this device. The [statement for missing content](Reading%20a%20database.md?bookmark=preserving-a-document) finds it, and a program must not change such content.

A database that synchronizes needs no special treatment. The changes reach the other devices at the next synchronization, through the [entity changes](Entity%20changes.md) that the program writes.

## Rules for every change

1.  Do everything that belongs together in one transaction. Start it with `BEGIN IMMEDIATE`, before reading the rows that the change depends on.
2.  Write the [entity change](Entity%20changes.md?bookmark=writing-an-entity-change) of every row that you add or change.
3.  Set `utcDateModified` to the current time in every row that you change, and `dateModified` in the tables that have it. Use the [exact date forms](Values.md?bookmark=dates-and-times). Rules 2 and 3 don't apply to a new [order of children](Entity%20changes.md?bookmark=the-order-of-children).
4.  Never change a [blob](Content%20storage.md?bookmark=blobs). New content is a new blob.
5.  Never delete a row with `DELETE`, except when you [erase](Deleting%20and%20erasing.md?bookmark=erasing) it or when you remove an [unused blob](Content%20storage.md?bookmark=unused-blobs).
6.  Change only the columns and the JSON fields that you know. Keep the others as they are.

## Common changes

| Change | Rows | Rules |
| --- | --- | --- |
| Add a note | A blob, a note, a branch | [Adding a note](Notes%20and%20branches.md?bookmark=adding-a-note) |
| Change the title | The note, a revision when none is recent, and the positions of the siblings when a parent sorts its children | [When Trilium creates revisions](Content%20storage.md?bookmark=when-trilium-creates-revisions), [Sorted children](Sorted%20children.md) |
| Change the content | A revision, a blob, the note, and the rows that depend on the content | [Changing the content of a note](#changing-the-content-of-a-note) |
| Save the current version of a note as a revision | A revision, and copies of the attachments | [Adding a revision](Content%20storage.md?bookmark=adding-a-revision) |
| Add earlier versions of a note | A revision for each version, with its content and its attachments | [Importing earlier versions](Content%20storage.md?bookmark=importing-earlier-versions) |
| Move a note | The new branch, and the old one as deleted | [Moving and cloning](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note) |
| Clone a note to a second parent | A branch | [Moving and cloning](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note) |
| Change the order of notes | The branches, and one entity change for the parent | [The order of children](Entity%20changes.md?bookmark=the-order-of-children) |
| Add or change an attribute | The attribute | [Writing attributes](Attributes.md?bookmark=writing-attributes) |
| Add a relation whose name has an inverse | Two attributes, one for each note | [Inverse relations](Attributes.md?bookmark=inverse-relations) |
| Create a note from a template | The note with the relation `~template`, and copies of the content, the attachments and the children of the template | [Templates](Attributes.md?bookmark=templates) |
| Share a note | A branch under `_share` | [Shared notes](Built-in%20notes.md?bookmark=shared-notes) |
| Bookmark a note | A branch under `_lbBookmarks` | [Bookmarks](Built-in%20notes.md?bookmark=bookmarks) |
| Add a day note | The notes for the year, the month and the day that are missing, each with its label | [Adding a day note](Calendars%2C%20tasks%20and%20reminders.md?bookmark=adding-a-day-note) |
| Change the state of a task | The label `taskState`, and the date of the completion | [Changing the state of a task](Calendars%2C%20tasks%20and%20reminders.md?bookmark=changing-the-state-of-a-task) |
| Add a reminder | One or more labels | [Writing a reminder](Calendars%2C%20tasks%20and%20reminders.md?bookmark=writing-a-reminder) |
| Add a file or an image to a note | A blob, an attachment, and the content that mentions it | [Adding an attachment](Content%20storage.md?bookmark=adding-an-attachment) |
| Delete a note | The note, its branches, attributes and attachments, the relations that point to it, and its descendants | [Deleting a note](Deleting%20and%20erasing.md?bookmark=deleting-a-note) |
| Restore a deleted note | The same rows | [Restoring a note](Deleting%20and%20erasing.md?bookmark=restoring-a-note) |
| Erase a note | The note, the branches that connect it to its parents, its attributes, attachments and revisions. The notes below it, and the relations of other notes, stay as deleted rows. | [Erasing](Deleting%20and%20erasing.md?bookmark=erasing) |
| Change a protected note | The rows of the change, with encrypted values | [Writing a protected row](Protected%20notes.md?bookmark=writing-a-protected-row) |
| Protect or unprotect a note | The note, its attachments and its revisions, each with a new blob | [Protecting and unprotecting a note](Protected%20notes.md?bookmark=protecting-and-unprotecting-a-note) |
| Set or change the password | Four options | [Changing the password](Protected%20notes.md?bookmark=changing-the-password) |
| Change a setting | The option | [Changing an option](Options.md?bookmark=changing-an-option) |

### Changing the content of a note

To change the content of a note, follow these steps in their order. If the current content is [missing on this device](Content%20storage.md?bookmark=empty-and-missing-content), open the note in Trilium first, so that it downloads the content.

1.  If the user might want the previous version back, add a [revision](Content%20storage.md?bookmark=adding-a-revision). Trilium does this [when none is recent](Content%20storage.md?bookmark=when-trilium-creates-revisions).
2.  Write the [new content](Content%20storage.md?bookmark=writing-content), and its blob ID into the note.
3.  Write the [derived attributes](Note%20types/Links%20and%20embeds.md?bookmark=what-a-writer-does), which repeat the links of the new content.
4.  Compare the attachments of the note with the new content, and set or clear their [`utcDateScheduledForErasureSince`](Content%20storage.md?bookmark=attachments-that-are-no-longer-used).
5.  If Trilium stores a [picture](Note%20types.md?bookmark=pictures-of-notes) of notes of this type, [mark the old picture as deleted](Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted).

### Example of a new note

This script adds the text note _Shopping_ with the label `#list=weekly` as the last child of `root`. It assumes that the highest position there is 20, but it also works in a [new database](#creating-a-database):

<details>
    <summary>The script that adds the note Shopping</summary>
    <pre><code class="language-text-x-sql">BEGIN IMMEDIATE;&#10;
INSERT INTO blobs (blobId, content, dateModified, utcDateModified)
VALUES ('o5bixpGAzSFn62WCt2Ox', '&lt;p&gt;Milk&lt;/p&gt;',
        '2026-12-26 12:00:00.000+0200', '2026-12-26 10:00:00.000Z');&#10;
INSERT INTO notes (noteId, title, isProtected, type, mime, blobId, isDeleted,
                   dateCreated, dateModified, utcDateCreated, utcDateModified)
VALUES ('aBcDeFgHiJkL', 'Shopping', 0, 'text', 'text/html', 'o5bixpGAzSFn62WCt2Ox', 0,
        '2026-12-26 12:00:00.000+0200', '2026-12-26 12:00:00.000+0200',
        '2026-12-26 10:00:00.000Z', '2026-12-26 10:00:00.000Z');&#10;
INSERT INTO branches (branchId, noteId, parentNoteId, notePosition, prefix, isExpanded,
                      isDeleted, utcDateModified)
VALUES ('root_aBcDeFgHiJkL', 'aBcDeFgHiJkL', 'root', 30, NULL, 0,
        0, '2026-12-26 10:00:00.000Z');&#10;
INSERT INTO attributes (attributeId, noteId, type, name, value, position, isInheritable,
                        isDeleted, utcDateModified)
VALUES ('mNoPqRsTuVwX', 'aBcDeFgHiJkL', 'label', 'list', 'weekly', 10, 0,
        0, '2026-12-26 10:00:00.000Z');&#10;
INSERT OR REPLACE INTO entity_changes
    (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
VALUES
    ('blobs', 'o5bixpGAzSFn62WCt2Ox', 'DyWCteHL3wmhinB7XeMYXMlo9Ew=', 0,
     'c1c1c1c1c1c1', 'NA', 'i1i1i1i1i1i1', 1, '2026-12-26 10:00:00.000Z'),
    ('notes', 'aBcDeFgHiJkL', 'yISnWERZot', 0,
     'c2c2c2c2c2c2', 'NA', 'i1i1i1i1i1i1', 1, '2026-12-26 10:00:00.000Z'),
    ('branches', 'root_aBcDeFgHiJkL', 'JTeYYxmtOC', 0,
     'c3c3c3c3c3c3', 'NA', 'i1i1i1i1i1i1', 1, '2026-12-26 10:00:00.000Z'),
    ('attributes', 'mNoPqRsTuVwX', 'OfX679fTk+', 0,
     'c4c4c4c4c4c4', 'NA', 'i1i1i1i1i1i1', 1, '2026-12-26 10:00:00.000Z');&#10;
COMMIT;</code></pre>
</details>

The identifiers and the dates are fixed here, so that a program can compare its own results with the blob ID and the four hashes. The script therefore works only once in the same database. If a statement fails, roll back the transaction. A real program creates random identifiers, uses the current time, and [reuses a blob](Content%20storage.md?bookmark=writing-content) that already exists.

For this note, the statements of [Reading a database](Reading%20a%20database.md) give these values:

| Statement | Result |
| --- | --- |
| [The tree](Reading%20a%20database.md?bookmark=reading-the-tree) | `root/aBcDeFgHiJkL`, `/Shopping` |
| [The content of a note](Reading%20a%20database.md?bookmark=reading-the-content) | `Shopping`, `text`, `text/html`, `0`, `o5bixpGAzSFn62WCt2Ox`, `<p>Milk</p>` |
| [The attributes of a note](Reading%20a%20database.md?bookmark=reading-attributes-attachments-and-revisions) | `label`, `list`, `weekly`, `0` |

## Creating a database

A program can create a document that Trilium opens. Trilium completes it at the first start: it adds the [built-in notes](Built-in%20notes.md) and the missing options with their default values.

1.  Create an empty SQLite database with the encoding UTF-8, which is the default, and run the statements of [The schema](Tables.md?bookmark=the-schema).
2.  Run the script below. Replace `:documentId` and `:documentSecret` with 16 random bytes each, in Base64, and `:utcNow` and `:localNow` with the current time in the two [date forms](Values.md?bookmark=dates-and-times).
3.  Write the entity changes of the 18 rows from the script. For the options, the entity change has `0` in `isSynced`. A desktop app and a server also create missing entity changes themselves. The mobile app and the standalone version don't, so a document for these two must contain them.
4.  [Add the notes](Notes%20and%20branches.md?bookmark=adding-a-note) below `root`, with everything that belongs to them. The [common changes](#common-changes) lead to the page for each kind of data.
5.  Name the file `document.db` and put it into an empty [data directory](Database%20file.md?bookmark=the-data-directory). In the mobile app and the standalone version, [restore it as a backup](Database%20file.md?bookmark=backups-and-copies) instead.

```sql
INSERT INTO options (name, value, isSynced, utcDateModified) VALUES
    ('dbVersion', '249', 0, :utcNow),
    ('initialized', 'true', 0, :utcNow),
    ('documentId', :documentId, 0, :utcNow),
    ('documentSecret', :documentSecret, 0, :utcNow),
    ('lastSyncedPull', '0', 0, :utcNow),
    ('lastSyncedPush', '0', 0, :utcNow),
    ('syncServerHost', '', 0, :utcNow),
    ('syncServerTimeout', '120', 0, :utcNow),
    ('syncProxy', '', 0, :utcNow),
    ('syncIncomplete', 'false', 0, :utcNow),
    ('openNoteContexts', '[{"notePath":"root","active":true}]', 0, :utcNow),
    ('theme', 'next', 0, :utcNow),
    ('lastDailyBackupDate', :utcNow, 0, :utcNow),
    ('lastWeeklyBackupDate', :utcNow, 0, :utcNow),
    ('lastMonthlyBackupDate', :utcNow, 0, :utcNow);

INSERT INTO blobs (blobId, content, dateModified, utcDateModified)
VALUES ('z4PhNX7vuL3xVChQ1m2A', '', :localNow, :utcNow);

INSERT INTO notes (noteId, title, isProtected, type, mime, blobId, isDeleted,
                   dateCreated, dateModified, utcDateCreated, utcDateModified)
VALUES ('root', 'root', 0, 'text', 'text/html', 'z4PhNX7vuL3xVChQ1m2A', 0,
        :localNow, :localNow, :utcNow, :utcNow);

INSERT INTO branches (branchId, noteId, parentNoteId, notePosition, isExpanded, isDeleted, utcDateModified)
VALUES ('none_root', 'root', 'none', 10, 1, 0, :utcNow);
```

*   All 15 options are needed. Except for `syncIncomplete`, Trilium doesn't add them by itself. Without `dbVersion`, it stops with an error before it opens the document. Without `lastSyncedPull`, it doesn't finish its start, and without `lastSyncedPush`, it writes an error to the log at each start. When one of the three dates is missing, it creates no automatic backups.
*   `initialized` must be exactly `true`. With any other value, Trilium shows its setup, because the script doesn't write the [option `zoomFactor`](Database%20file.md?bookmark=recognizing-a-trilium-database). When the user then creates a new document or connects to a synchronization server, Trilium deletes all the tables.
*   Each document needs its own `documentId` and `documentSecret`, which are its [identity](Options.md?bookmark=options-that-a-reader-needs). Never copy the two into a document with other notes.
*   The document has no password. A server asks for one at the first visit, and a desktop app when the user protects the first note. A program can also [set it](Protected%20notes.md?bookmark=changing-the-password).
*   The [built-in notes](Built-in%20notes.md) aren't needed. However, a shared note, a bookmark, a launcher and a task state are children of such notes: see [In a new database](Built-in%20notes.md?bookmark=in-a-new-database).
*   A program can write other options too, such as `locale` or `firstDayOfWeek`, with the `isSynced` that the [Option reference](Option%20reference.md) gives for each of them. Trilium keeps their values, and adds only the options that are missing.
*   Trilium gives its own new documents one more option, which is synchronized: `textNoteEditorType` with the value `ckeditor-classic`, for a text editor with a fixed toolbar. Without this option, the toolbar floats.

## What Trilium checks and repairs

A desktop app and a server check the database 4 seconds after the start and then every hour. The mobile app and the standalone version run this check only when the user asks for it, with _Options_ → _Database_ → _Find and fix consistency issues_. The check repairs these problems, and writes each repair to the log:

| Problem | Repair |
| --- | --- |
| A live note has no live branch. | Trilium adds it under `root`, with the prefix `recovered`. |
| The parent of a live branch doesn't exist. | Trilium deletes the branch. If the note has no other one, it adds the note under `root`, with the prefix `recovered`. Trilium doesn't look for this problem in the branches of `root` itself. |
| The note of a live branch doesn't exist or is deleted, or the parent is deleted. | Trilium deletes the branch. |
| Two live branches connect the same two notes. | Trilium keeps the one with the earliest `utcDateModified` and deletes the others. |
| The branches form a cycle. | Trilium deletes one branch of the cycle. It doesn't find a cycle that contains `root`. |
| A note of the type `search` has children. | Trilium moves the children to `root`, with the prefix `recovered`. |
| The note of a live attribute doesn't exist or is deleted. | Trilium deletes the attribute. |
| The target of a relation doesn't exist, is deleted or is empty. | Trilium deletes the relation, except when the target ID starts with `_help`. In a [new database](Built-in%20notes.md?bookmark=in-a-new-database), the target can also be a built-in note, because Trilium creates these notes before the check. |
| The type of an attribute is neither `label` nor `relation`. | Trilium changes it to `label`. |
| The [name](Attributes.md?bookmark=names) of an attribute is empty or has a character that isn't allowed. | Trilium replaces each of these characters with `_`, and an empty name with `unnamed`. |
| The owner of a live attachment doesn't exist or is deleted. | Trilium deletes the attachment. |
| The blob of a live note doesn't exist, or its content is `NULL`. | Trilium gives the note empty content, or `{}` when its MIME type is `application/json`. It can't repair a protected note, and looks for `NULL` only in a database smaller than 500 MB. |
| The blob of a revision or of an attachment doesn't exist. | Trilium erases the revision or the attachment. |
| A row has no entity change. | Trilium creates it. |
| An entity change has no row, and isn't marked as erased. | Trilium removes the entity change from its table. |
| A row exists, but its entity change is marked as erased. | Trilium removes the row from its table. |
| `lastSyncedPush` is higher than the highest `id` in `entity_changes`. | Trilium lowers it. |

Most repairs reach the other devices too. Only these stay on the device: the corrected name of an attribute, the new content of a note whose blob doesn't exist, and the repairs in the last three rows of the table. The check doesn't run while `syncIncomplete` is `true`. It doesn't read the content of notes, so it finds neither malformed HTML nor invalid JSON. Trilium doesn't notice a [changed row without a new entity change](Entity%20changes.md?bookmark=what-happens-without-entity-changes) either.

### Mistakes that Trilium does not repair

| Mistake | Result |
| --- | --- |
| A [`BLOB`](Values.md?bookmark=storage-classes) in a column of `notes`, `branches` or `attributes` | Trilium can't open the database. |
| A new document [without the option `lastSyncedPull`](#creating-a-database) | Trilium doesn't finish its start. |
| An [icon pack](Note%20types/Other%20note%20types.md?bookmark=icon-packs) without the object `icons` | The interface doesn't start. |
| An entity change with an [unknown `entityName`](Entity%20changes.md?bookmark=writing-an-entity-change) | The whole document doesn't synchronize anymore. |
| [`null`](Note%20types.md?bookmark=empty-and-unexpected-content) as the content of a canvas or a mind map, or instead of a row in a [spreadsheet](Note%20types/Spreadsheets.md?bookmark=writing-a-workbook) with the MIME type `application/json` | The full-text search fails in the whole document. |
| `{}` as the content of a [mind map](Note%20types/Mind%20maps.md?bookmark=unexpected-content) | Trilium can damage other mind maps that the user opens in the same tab. |
| `{}` as the content of a [canvas](Note%20types/Canvas.md?bookmark=unexpected-content) | Trilium can store the drawing of another note in this canvas. |
| An [attachment](Content%20storage.md?bookmark=adding-an-attachment) with an empty `role`, `mime` or `title` | Trilium can neither save nor delete the note. |
| A date or a time that can't be read, on a [card of a board](Note%20types/Collections.md?bookmark=attributes-on-cards-and-events) | The window stops responding when the user opens the board. |
| A [form of HTML](Note%20types/Text%20notes.md?bookmark=forms-that-trilium-cannot-open) that the editor can't read, such as a footnote with an empty ID | Trilium can't open the note. With two of these forms, the next edit replaces its content. |

## What a program must not change

A [copy for somebody else](Database%20file.md?bookmark=giving-a-copy-to-somebody-else) is an exception: it needs some of these changes.

*   The [local tables](Tables.md?bookmark=local-tables), and the table `notification_deliveries`.
*   The options `documentId`, `documentSecret`, `dbVersion`, `initialized`, `lastSyncedPull`, `lastSyncedPush` and `syncIncomplete`. If `syncIncomplete` is `false` while rows are still missing, Trilium treats the missing rows as damage. It then deletes the branches and attributes that refer to them, on all devices.
*   The [password options](Protected%20notes.md?bookmark=keys), except all four together.
*   The [built-in notes](Built-in%20notes.md?bookmark=rules-for-a-writer), except where their page allows it.
*   The entity changes of erased rows, except when you [add an erased branch again](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note).

## Testing a program

To test a program, open its result with Trilium. If the document synchronizes, [turn this off for the test](Database%20file.md?bookmark=backups-and-copies), because the changes would reach the other devices. The check runs 4 seconds after the start, and writes its result to the log in the folder `log` of the [data directory](Database%20file.md?bookmark=the-data-directory). A correct database gives the line `All consistency checks passed with no errors detected`. A new database without entity changes gives `All consistency checks passed after some fixes` at the first start, because Trilium adds them. Each repair has a line with `Consistency issue fixed:`, and each problem that Trilium can't repair has a line with `Consistency error:`.

This statement does most of the check without Trilium. It looks for the problems that Trilium repairs, and for some of the [mistakes that Trilium doesn't repair](#mistakes-that-trilium-does-not-repair). In a correct database, it returns no rows:

<details>
    <summary>The check statement</summary>
    <pre><code class="language-text-x-sql">WITH RECURSIVE
    live (noteId) AS (
        SELECT noteId FROM notes WHERE isDeleted = 0
    ),
    above (noteId, ancestorId) AS (
        SELECT noteId, parentNoteId FROM branches
        WHERE isDeleted = 0 AND noteId IN (
            SELECT noteId FROM branches WHERE isDeleted = 0 GROUP BY noteId HAVING count(*) &gt; 1)
        UNION
        SELECT above.noteId, branches.parentNoteId
        FROM above
        JOIN branches ON branches.noteId = above.ancestorId AND +branches.isDeleted = 0
    ),
    reached (noteId) AS (
        SELECT 'root'
        UNION
        SELECT branches.noteId
        FROM reached
        JOIN branches ON branches.parentNoteId = reached.noteId AND +branches.isDeleted = 0
        JOIN notes ON notes.noteId = branches.noteId AND +notes.isDeleted = 0
    ),
    white_space (characters) AS (
        SELECT char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198,
                    8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)
    ),
    contents (id, blobId) AS (
        SELECT noteId, blobId FROM notes WHERE isDeleted = 0
        UNION ALL SELECT attachmentId, blobId FROM attachments
        UNION ALL SELECT revisionId, blobId FROM revisions
    ),
    rows_with_changes (entityName, entityId, utcDate) AS (
        SELECT 'notes', noteId, utcDateModified FROM notes
        UNION ALL SELECT 'branches', branchId, utcDateModified FROM branches
        UNION ALL SELECT 'attributes', attributeId, utcDateModified FROM attributes
        UNION ALL SELECT 'attachments', attachmentId, utcDateModified FROM attachments
        UNION ALL SELECT 'revisions', revisionId, utcDateModified FROM revisions
        UNION ALL SELECT 'blobs', blobId, utcDateModified FROM blobs
        UNION ALL SELECT 'options', name, utcDateModified FROM options
        UNION ALL SELECT 'etapi_tokens', etapiTokenId, utcDateModified FROM etapi_tokens
        UNION ALL SELECT 'notifications', notificationId, utcDateModified FROM notifications
        UNION ALL SELECT 'notification_marks', markId, utcDateCreated FROM notification_marks
        UNION ALL SELECT 'notification_private_texts', notificationId, utcDateModified FROM notification_private_texts
        UNION ALL SELECT 'notification_channel_records', recordId, utcDateModified FROM notification_channel_records
    )
SELECT 'root or its branch none_root is missing' AS problem, 'root' AS id
WHERE 'root' NOT IN (SELECT noteId FROM live) OR NOT EXISTS (
    SELECT 1 FROM branches WHERE branchId = 'none_root' AND noteId = 'root'
        AND parentNoteId = 'none' AND isDeleted = 0)
UNION ALL
SELECT 'note with the ID none', noteId FROM notes WHERE noteId = 'none'
UNION ALL
SELECT 'note without a live branch', noteId FROM live
WHERE noteId NOT IN (SELECT noteId FROM branches WHERE isDeleted = 0)
UNION ALL
SELECT 'branch without a live note', branchId FROM branches
WHERE isDeleted = 0 AND noteId NOT IN (SELECT noteId FROM live)
UNION ALL
SELECT 'branch without a live parent', branchId FROM branches
WHERE isDeleted = 0 AND branchId &lt;&gt; 'none_root' AND parentNoteId NOT IN (SELECT noteId FROM live)
UNION ALL
SELECT 'several branches between two notes', min(branchId) FROM branches
WHERE isDeleted = 0 GROUP BY noteId, parentNoteId HAVING count(*) &gt; 1
UNION ALL
SELECT 'note in a cycle', noteId FROM above WHERE noteId = ancestorId
UNION ALL
SELECT 'note that root doesn''t reach', noteId FROM live
WHERE noteId NOT IN (SELECT noteId FROM reached)
UNION ALL
SELECT 'child of a saved search', branchId FROM branches
WHERE isDeleted = 0 AND parentNoteId IN (SELECT noteId FROM notes WHERE type = 'search')
UNION ALL
SELECT 'attribute without a live note', attributeId FROM attributes
WHERE isDeleted = 0 AND noteId NOT IN (SELECT noteId FROM live)
UNION ALL
SELECT 'relation without a live target', attributeId || ' to ' || value FROM attributes
WHERE isDeleted = 0 AND type = 'relation' AND substr(value, 1, 5) &lt;&gt; '_help'
    AND value NOT IN (SELECT noteId FROM live)
UNION ALL
SELECT 'wrong type of an attribute', attributeId FROM attributes
WHERE isDeleted = 0 AND type NOT IN ('label', 'relation')
UNION ALL
SELECT 'wrong name of an attribute', attributeId FROM attributes
WHERE isDeleted = 0 AND (name = '' OR name GLOB '*[ -/;-@[-^`{-~]*')
UNION ALL
SELECT 'attachment without a live owner', attachmentId FROM attachments
WHERE isDeleted = 0 AND ownerId NOT IN (SELECT noteId FROM live)
    AND ownerId NOT IN (SELECT revisionId FROM revisions)
UNION ALL
SELECT 'attachment with an empty role, mime or title', attachmentId FROM attachments, white_space
WHERE '' IN (trim(role, characters), trim(mime, characters), trim(title, characters))
UNION ALL
SELECT 'missing blob', id FROM contents
WHERE NOT EXISTS (SELECT 1 FROM blobs WHERE blobs.blobId = contents.blobId AND content IS NOT NULL)
UNION ALL
SELECT 'BLOB in a column for text', noteId FROM notes
WHERE 'blob' IN (typeof(noteId), typeof(title), typeof(type), typeof(mime), typeof(blobId))
UNION ALL
SELECT 'BLOB in a column for text', branchId FROM branches
WHERE 'blob' IN (typeof(branchId), typeof(noteId), typeof(parentNoteId), typeof(prefix))
UNION ALL
SELECT 'BLOB in a column for text', attributeId FROM attributes
WHERE 'blob' IN (typeof(attributeId), typeof(noteId), typeof(type), typeof(name), typeof(value))
UNION ALL
SELECT 'text in a column for a boolean', noteId FROM notes
WHERE 'text' IN (typeof(isProtected), typeof(isDeleted))
UNION ALL
SELECT 'text in a column for a boolean', branchId FROM branches
WHERE 'text' IN (typeof(isExpanded), typeof(isDeleted))
UNION ALL
SELECT 'text in a column for a boolean', attributeId FROM attributes
WHERE 'text' IN (typeof(isInheritable), typeof(isDeleted))
UNION ALL
SELECT 'text in a column for a boolean', attachmentId FROM attachments
WHERE 'text' IN (typeof(isProtected), typeof(isDeleted))
UNION ALL
SELECT 'null or {} in a canvas or a mind map', noteId FROM notes JOIN blobs USING (blobId)
WHERE isDeleted = 0 AND type IN ('canvas', 'mindMap')
    AND trim(CAST(content AS TEXT), char(9, 10, 13, 32)) IN ('null', '{}')
UNION ALL
SELECT 'date in another form', entityName || ' ' || entityId FROM rows_with_changes
WHERE entityName &lt;&gt; 'blobs'
    AND utcDate NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
UNION ALL
SELECT 'entity change with a date in another form', entityName || ' ' || entityId FROM entity_changes
WHERE entityName &lt;&gt; 'blobs'
    AND utcDateChanged NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
UNION ALL
SELECT 'row without an entity change', r.entityName || ' ' || r.entityId FROM rows_with_changes AS r
LEFT JOIN entity_changes AS c ON c.entityName = r.entityName AND c.entityId = r.entityId
WHERE c.id IS NULL
UNION ALL
SELECT 'row that is newer than its entity change', r.entityName || ' ' || r.entityId
FROM rows_with_changes AS r
JOIN entity_changes AS c ON c.entityName = r.entityName AND c.entityId = r.entityId
WHERE c.isErased = 0 AND c.entityName &lt;&gt; 'blobs' AND c.utcDateChanged &lt; r.utcDate
UNION ALL
SELECT 'row that is marked as erased', r.entityName || ' ' || r.entityId FROM rows_with_changes AS r
JOIN entity_changes AS c ON c.entityName = r.entityName AND c.entityId = r.entityId
WHERE c.isErased = 1
UNION ALL
SELECT 'entity change without a row', c.entityName || ' ' || c.entityId FROM entity_changes AS c
LEFT JOIN rows_with_changes AS r ON r.entityName = c.entityName AND r.entityId = c.entityId
WHERE c.isErased = 0 AND c.entityName &lt;&gt; 'note_reordering' AND r.entityId IS NULL
UNION ALL
SELECT 'lastSyncedPush is too high', value FROM options
WHERE name = 'lastSyncedPush' AND CAST(value AS INTEGER) &gt; (SELECT ifnull(max(id), 0) FROM entity_changes);</code></pre>
</details>

### Interpreting the results

These results aren't mistakes:

| Result | When it appears | Cause |
| --- | --- | --- |
| `relation without a live target`, for a built-in note such as `_template_board` | In a [new database](Built-in%20notes.md?bookmark=in-a-new-database) | Trilium creates the built-in notes at its first start. The result names the target. |
| `date in another form` and `row that is newer than its entity change`, for the options `totpEncryptionSalt`, `totpEncryptedSecret` and `totpVerificationHash` | In a [migrated](../Trilium%20database%20format.md?bookmark=versions) database | A migration of Trilium wrote these dates with a `T`, and without new entity changes. |
| `attachment without a live owner`, when `entity_changes` has the `ownerId` as an erased revision | After Trilium [erased](Deleting%20and%20erasing.md?bookmark=erasing) a revision | The attachments of the revision stay until the next check of the database deletes them. |

In a cycle, the statement reports the notes with several branches. When `root` doesn't reach the cycle, it reports all of its notes as notes that `root` doesn't reach.

The statement doesn't check everything:

*   In the name of an attribute, it finds only the forbidden printable characters of ASCII, from the space to `~`. It finds neither control characters, such as a tab, nor forbidden characters outside ASCII.
*   It checks neither the [hashes](Entity%20changes.md?bookmark=the-hash-of-a-row) nor the [blob IDs](Content%20storage.md?bookmark=blob-ids). To test these two, compute them for every row of a document that Trilium wrote, and compare the results with the stored values. A few hashes differ from the recipe in a normal document, and the linked section names them.
*   Of the dates, it checks only the `utcDateChanged` of the entity changes and the `utcDateModified` of their rows, and neither of them for blobs. It finds neither a `branchId` in another form nor an [option](#creating-a-database) that is missing in a new database. In the content of the notes, it only finds `null` and `{}` in a canvas or a mind map.
*   It doesn't report content that Trilium hasn't downloaded, because this isn't a mistake. For this, use the [statement for missing content](Reading%20a%20database.md?bookmark=preserving-a-document).