# Content storage
The content of notes, attachments and revisions is in the `blobs` table. Each row of the other three tables refers to its content with a `blobId`, as the [data model](../Trilium%20database%20format.md?bookmark=the-data-model) shows.

*   An _attachment_ is a file or a picture that belongs to one note. A text note, for example, shows its images from its attachments.
*   A _revision_ is an earlier version of one note.
*   A revision has its own copies of the attachments, so the owner of an attachment is either a note or a revision. The column `ownerId` has the ID of one of the two, and nothing shows which. Look it up in both tables.
*   Several rows can refer to the same blob. When a note without attachments didn't change after a revision, the two share one.

## Blobs

| Column | Type | Description |
| --- | --- | --- |
| `blobId` | Text | The primary key, [computed from the content](#blob-ids) |
| `content` | Text or binary | The content. It is [encrypted](Protected%20notes.md) when it belongs to a protected row. |
| `textRepresentation` | Text or `NULL` | [Text that was extracted](#extracted-text) from a picture or a document |
| `dateModified`, `utcDateModified` | Text | When the row was written, or when its [extracted text](#extracted-text) was. For the content of an [imported note](Notes%20and%20branches.md?bookmark=adding-a-note), Trilium writes the date of the last change of the note into `utcDateModified`, even if other notes already share the blob. |

The content of a blob never changes, except for [two cases](#extracted-text) in which its bytes are written again. When the content of a note changes, the note gets another `blobId`, and the old blob stays only as long as another row needs it. Never write new content into an existing blob: other notes can share it, and other devices assume that a blob ID always means the same content.

### Blob IDs

```
blobId = first 20 characters of base64(sha512(content)), with "+" as "X" and "/" as "Y"
```

`content` is the content as bytes. Text is encoded as UTF-8. For protected content, a [prefix](Protected%20notes.md?bookmark=blob-ids-of-protected-content) comes first.

| Content | Blob ID |
| --- | --- |
| Empty | `z4PhNX7vuL3xVChQ1m2A` |
| `<p>Secret</p>` | `i4O2Yn3SE4T6Y9hqOYjB` |
| The 8 bytes `89 50 4E 47 0D 0A 1A 0A` | `64tUiRYWcurEhWK5HkS5` |

A reader must treat the ID as an opaque key and must not check it against the content. Earlier versions of Trilium computed IDs in other ways, and these IDs are still in use.

### Storage classes of content

The storage class of `content` doesn't show whether the content is text:

*   Trilium stores the text that it saves itself as `TEXT`, and binary content as `BLOB`. The encrypted form of [protected content](Protected%20notes.md) is text too. Trilium doesn't write a blob that already exists, so binary content can also be `TEXT`: for example, a file with the same bytes as text that was saved before.
*   Content that arrived from another device is stored as `BLOB`, even when it is text. In a database that was filled by synchronization, nearly all content is `BLOB`.

A reader must therefore read the bytes of the value in both cases, and then [decide from the type](#text-and-binary-content) whether they are text. In SQL, `CAST(content AS TEXT)` gives the text in both cases, and `CAST(content AS BLOB)` gives the bytes. `length(content)` counts characters for `TEXT` and bytes for `BLOB`, so measure `length(CAST(content AS BLOB))` instead.

A writer stores text and encrypted content as `TEXT`, and binary content as `BLOB`.

### Text and binary content

The content of a note or of a revision is text when at least one of these is true. An attachment has no type, so only the last two points apply to it:

*   The type is `text`, `code`, `relationMap`, `search`, `render`, `book`, `mermaid`, `canvas`, `webView` or `plugin`.
*   The MIME type starts with `text/`.
*   The MIME type is `application/javascript`, `application/x-javascript`, `application/json`, `application/x-sql`, `image/svg+xml`, `application/inkml+xml` or `application/vnd.excalidraw+json`.

The comparison is exact: `TEXT/PLAIN` or `application/json;charset=utf-8` isn't text. All text is UTF-8. A writer doesn't add a byte order mark, but text that the user pasted can start with one, and a reader can remove it. When Trilium saves text that isn't valid UTF-8, it replaces the invalid bytes with U+FFFD, so convert a file in another encoding before you store it as text. All other content is binary, and must be kept byte for byte. A writer stores the bytes themselves, never their Base64 form.

### Empty and missing content

Empty content is an empty `TEXT` or `BLOB` value in the blob `z4PhNX7vuL3xVChQ1m2A`. Many notes share it, for example all notes that only group other notes. Like every other blob, it must be in the table. Never write `NULL` into `content`. A reader treats a `NULL` as empty.

Empty content under any other `blobId` means that the content is missing on this device. In this case, Trilium downloaded only the row, because the content is larger than the limit of this device, or because the download isn't finished. The [option](Options.md) `syncMaxBlobContentSize` has the limit in bytes, and `0` means no limit. The complete content is on the synchronization server, unless this server is itself still downloading it from another one. A reader must not report such a note as empty, and a writer must not change its content.

### Extracted text

`textRepresentation` is plain text that Trilium extracted from the content, so that a search finds it: the text in a picture (OCR), or the text of a PDF, an Office document or an e-book. It is an aid for searching and can always be created again. A reader that wants the document itself uses `content`.

`NULL` usually means that Trilium never looked for text, and an empty string means that it found none. In a protected blob, the empty string is encrypted as well.

The text isn't part of the blob ID, so writing it doesn't create a new blob. It is part of the [hash of the blob](Entity%20changes.md?bookmark=the-hash-of-a-blob), so the entity change must be written again. Write the current time into both dates of the blob and into the entity change, because of two versions of a blob, the one with the later date wins on the other devices. Trilium before v0.110.0 kept the dates, so two devices can have the same date for a blob with its text and without it. Only two other changes of a blob are allowed: writing [missing content](#empty-and-missing-content), and [encrypting again](Protected%20notes.md?bookmark=blob-ids-of-protected-content) the content that was encrypted before a reset of the password.

### Writing content

1.  Compute the [blob ID](#blob-ids) of the new content. The ID of protected content is [computed in another way](Protected%20notes.md?bookmark=blob-ids-of-protected-content).
2.  If `blobs` has no row with this ID, add it, with the content in the right [storage class](#storage-classes-of-content) and the current time in both dates. The content of a protected row is [encrypted](Protected%20notes.md?bookmark=encrypting-a-value). Write its [entity change](Entity%20changes.md?bookmark=writing-an-entity-change). If the row exists, but its content is [missing on this device](#empty-and-missing-content), write the content into it and change nothing else.
3.  Write the ID into the `blobId` of the note, attachment or revision, and update its `utcDateModified`, and its `dateModified` if the table has this column. Write its entity change.
4.  If no other row uses the old blob, [remove it](#unused-blobs).

Other rows depend on the content of a note, such as the attributes that repeat its links: see [Changing the content of a note](Writing%20to%20a%20database.md?bookmark=changing-the-content-of-a-note).

The plain content of a blob can have at most 391,643,136 bytes. Trilium refuses to store more, because synchronization can't send it.

### Unused blobs

A blob is unused when no row of `notes`, `attachments` and `revisions` refers to it. Deleted rows count as well: the blob of a deleted note is still in use. Remove an unused blob together with its entity change, without marking the entity change as erased:

```sql
DELETE FROM blobs WHERE blobId = :blobId;
DELETE FROM entity_changes WHERE entityName = 'blobs' AND entityId = :blobId;
```

These statements remove all unused blobs at once, for example after [erasing](Deleting%20and%20erasing.md?bookmark=erasing) several rows:

```sql
DELETE FROM blobs
WHERE NOT EXISTS (SELECT 1 FROM notes WHERE notes.blobId = blobs.blobId)
    AND NOT EXISTS (SELECT 1 FROM attachments WHERE attachments.blobId = blobs.blobId)
    AND NOT EXISTS (SELECT 1 FROM revisions WHERE revisions.blobId = blobs.blobId);

DELETE FROM entity_changes
WHERE entityName = 'blobs'
    AND NOT EXISTS (SELECT 1 FROM blobs WHERE blobs.blobId = entity_changes.entityId);
```

A program can also leave unused blobs in the database. A desktop app and a server remove them 5 minutes after their start and then every 4 hours, and the mobile app and the standalone version at their next synchronization. Until then, their content stays in the file.

## Attachments

| Column | Type | Description |
| --- | --- | --- |
| `attachmentId` | Text | The primary key: see [Identifiers](Values.md?bookmark=identifiers) |
| `ownerId` | Text | The ID of the note or of the revision that owns the attachment |
| `role` | Text | What the attachment is for: see the next table |
| `mime` | Text | The MIME type of the content. It can't be empty. |
| `title` | Text | The title, usually a file name. It can't be empty. It is [encrypted](Protected%20notes.md) when `isProtected` is `1`. |
| `isProtected` | Integer | `1` when the attachment is protected. Trilium protects the attachments together with the note, but a reader must use the value of the attachment itself. |
| `position` | Integer | The order among the attachments of the owner, usually in steps of 10. It can also be 0 or negative, for example for a shape in the [library of a canvas](Note%20types/Canvas.md?bookmark=the-library). |
| `blobId` | Text | The content |
| `dateModified`, `utcDateModified` | Text | When the row last changed |
| `utcDateScheduledForErasureSince` | Text or `NULL` | When Trilium noticed that [the note no longer uses the attachment](#attachments-that-are-no-longer-used) |
| `isDeleted`, `deleteId` | Integer, text or `NULL` | See [Deleting and erasing](Deleting%20and%20erasing.md) |

The role shows who created the attachment and why:

| Role | Content |
| --- | --- |
| `image` | A picture that the user placed in the note, or a [picture of the note](Note%20types.md?bookmark=pictures-of-notes) that Trilium created |
| `file` | A file that the user attached. A drawing inside a text note is a file with the MIME type `application/vnd.excalidraw+json`. |
| `favicon`, `coverImage` | The pictures of a [link preview](Note%20types/Links%20and%20embeds.md?bookmark=link-previews) |
| `viewConfig` | How the user arranged a [collection](Note%20types/Collections.md), or where the user stopped reading a PDF. JSON. |
| `canvasLibraryItem` | A shape in the library of a [canvas](Note%20types/Canvas.md) |
| `importSource` | The original data of a page that was imported from OneNote. Trilium writes it only when the user asked for it. |
| `transcript` | The transcript of a [recording](Note%20types/Files%20and%20images.md?bookmark=transcripts) |
| `tocCache` | The [headings of a document](Note%20types/Files%20and%20images.md?bookmark=the-headings-cache). Trilium creates it again when it is missing, so a program can ignore it and leave it out of copies. |

Scripts and other programs can use other roles. A reader must keep an attachment with an unknown role, and treat it as a file.

The title isn't unique. However, some features find an attachment by its title and its owner, as the page of each note type describes. If several have the same title, Trilium reads the one with the lowest `position`. A writer must not add a second attachment with a title that such a feature uses.

### Adding an attachment

Add the blob, then the row in `attachments`, then the entity changes of both, in the same order. For the `position`, take the highest position among the attachments of the owner plus 10, including the deleted ones. The first attachment gets the position 10.

`ownerId`, `role`, `mime` and `title` must have at least one character that isn't white space. With an empty value, Trilium can't show the attachments of the note anymore, and can neither save nor delete the note. Nothing repairs this.

How the content refers to its attachments depends on the type of the note. In a text note, for example, an image has the address `api/attachments/<attachmentId>/image/<name>`. For more information, see [Images](Note%20types/Links%20and%20embeds.md?bookmark=images).

An attachment belongs to one owner only, so a writer refers to it only in the content of this owner. To use the same picture in another note, add another attachment. Both can refer to the same blob. When the content names an attachment by its ID, a reader should accept the ID of an attachment with another owner too. For example, a duplicate of an [AI chat](Note%20types/AI%20chats.md?bookmark=attached-files) refers to the attachments of the original chat.

### Attachments that are no longer used

When Trilium saves a text note, a Markdown note, a canvas, a mind map, a spreadsheet or a handwriting note, it looks for the attachments of the note in the new content. An attachment with the role `image`, `file`, `favicon` or `coverImage` that the content no longer mentions gets the current time in `utcDateScheduledForErasureSince`. It stays live, and the user can still see it in the list of attachments. If the content mentions the attachment again, the column returns to `NULL`. [Mentions that keep an attachment](Note%20types/Links%20and%20embeds.md?bookmark=mentions-that-keep-an-attachment) lists what counts as a mention. Some mentions contain the title of the attachment instead of its ID. Trilium never writes a date for the [pictures of notes](Note%20types.md?bookmark=pictures-of-notes) and for the attachments with other roles.

A desktop app and a server [erase](Deleting%20and%20erasing.md) the attachment 30 days after this date, without looking at the content again. The option `eraseUnusedAttachmentsAfterSeconds` can set another period. This step doesn't check the role, so a program must never write a date into this column of an attachment that has to stay.

When you remove an image from the content, write the current time into `utcDateScheduledForErasureSince`, or leave this work to Trilium, which does it at the next change of the note. When you mention an attachment again, you must set the column to `NULL`. If you add an attachment to a note of one of these types without mentioning it in the content, Trilium can remove it later.

## Revisions

| Column | Type | Description |
| --- | --- | --- |
| `revisionId` | Text | The primary key: see [Identifiers](Values.md?bookmark=identifiers) |
| `noteId` | Text | The note |
| `type`, `mime` | Text | The type and the MIME type of the note at that time. An old revision can have a [former name of a type](Note%20types.md?bookmark=older-forms). |
| `title` | Text | The title of the note at that time. It is [encrypted](Protected%20notes.md) when `isProtected` is `1`. The text `[protected]` means that Trilium [lost the title](Protected%20notes.md?bookmark=reading-a-protected-row). |
| `description` | Text | A name that the user gave to the revision, or a description that Trilium wrote in the language of the interface, such as `Unsaved changes`. It is empty for most revisions, and never encrypted. |
| `source` | Text | What created the revision: see the next table |
| `isProtected` | Integer | `1` when the revision is protected. Trilium protects and unprotects the revisions together with their note. |
| `blobId` | Text | The content of the note at that time |
| `dateLastEdited`, `utcDateLastEdited` | Text | When the note was last changed before the revision, so the time of the version itself |
| `dateCreated`, `utcDateCreated` | Text | When the revision was created |
| `utcDateModified` | Text | When the row last changed, for example its description |

| Source | Created |
| --- | --- |
| `auto` | By Trilium, before a change. All revisions from before v0.103.0 have this value too. |
| `manual` | By the user or a [bulk action](Note%20types/Saved%20searches.md?bookmark=bulk-actions), or by Trilium before it converts the note into another format |
| `etapi` | By a program that uses ETAPI |
| `llm` | Before a change by an AI assistant |
| `restore` | Before another revision was restored |
| `draft` | From the changes of an editor that couldn't save them, because the note had changed elsewhere |
| `fragment` | From an edited [excerpt](Note%20types/Links%20and%20embeds.md?bookmark=excerpts) that couldn't be put back into its note |

A revision is a complete copy of the title, the content and the attachments, not a diff. The attributes and the branches of the note aren't part of it, and the database has no history of them. Trilium creates a revision before it changes the note, so an automatic revision has the version _before_ the change. The current version is only in the note itself. The revisions `draft` and `fragment` are different: they have content that never was in the note.

To list the history of a note, sort its revisions by `utcDateCreated`.

### Attachments in revisions

A revision has copies of the attachments that the note had, with IDs of their own and with the ID of the revision in `ownerId`. The content of the revision refers to these copies:

*   The ID in an address, such as `api/attachments/<attachmentId>/image/<name>` or `api/attachments/<attachmentId>/open`, is the ID of the copy. The same applies to `data-attachment-id="<attachmentId>"` and to `attachmentId=<attachmentId>`, except in the links of a text note.
*   In a text note, the `href` of a link to an attachment, such as `#root/<noteId>?viewMode=attachments&amp;attachmentId=<attachmentId>`, becomes `api/attachments/<attachmentId>/download`. Its other parameters, such as the page of a PDF, are lost. The class and the text of the link stay.
*   In an [AI chat](Note%20types/AI%20chats.md?bookmark=attached-files), only the addresses in the field `url` have the IDs of the copies.
*   The titles of the copies stay the same. The picture of a [drawing](Note%20types/Links%20and%20embeds.md?bookmark=drawings) therefore still has the ID of the original drawing in its title.

To restore a revision, first add a revision of the current version with the source `restore`, and mark the live attachments of the note as deleted, because the attachments of the revision replace them. Then give the note the title, the type, the MIME type and the content of the revision. Copy the attachments back with new IDs, in the order of their `position`, and replace the IDs in the content. In a text note, also turn each download address back into the link with `attachmentId`. A download address doesn't count as a mention, so if it stayed, Trilium would erase the file later. A revision with the source `fragment` has only a part of the note and can't be restored.

In a revision that was created before v0.108.0, the content can still name the attachments of the note itself. Some of them might no longer exist.

### When Trilium creates revisions

Trilium creates an automatic revision before it saves new content or a new title, when all of these are true:

*   The note was created more than `revisionSnapshotTimeInterval` seconds ago, 600 by default.
*   The note has no revision that was created within this time.
*   The [flag](Attributes.md?bookmark=values) `disableVersioning`, own or inherited, isn't on for the note, and its type is neither `file` nor `image`.

Regardless of these conditions, Trilium also creates a revision each time the user replaces the file of a file note, of an image note or of an attachment, and each time the user opens such a file in another program and saves it back. A change in the PDF viewer and the compression of existing pictures don't create one.

The option `revisionSnapshotNumberLimit` limits the number of revisions of a note. If the note has or inherits the label `versioningLimit`, and its value starts with a whole number, this number counts instead. A negative value, such as the default `-1`, means no limit, and with `0`, Trilium keeps no revisions. When there are more, Trilium erases the oldest ones. It neither counts nor erases the revisions with a description, unless the option `revisionIgnoreNamedSnapshots` is `false`.

### Adding a revision

The new row in `revisions` has these values:

| Column | Value |
| --- | --- |
| `revisionId`, `noteId` | A new [identifier](Values.md?bookmark=identifiers), and the ID of the note |
| `title`, `type`, `mime`, `isProtected`, `blobId` | The current values of the note. The encrypted title of a protected note can be copied unchanged. |
| `dateLastEdited`, `utcDateLastEdited` | The `dateModified` and the `utcDateModified` of the note |
| `dateCreated`, `utcDateCreated`, `utcDateModified` | The current time |
| `source` | `auto` for the version before a change by the program, and `manual` when the user asked for the revision |
| `description` | Empty, unless the user gave a name |

1.  Add this row.
2.  If the note has attachments, copy each live one except those with the role `tocCache`. The copy is a [new attachment](#adding-an-attachment) with the revision as its owner, and with the `role`, `mime`, `title`, `isProtected`, `position` and `blobId` of the original. Set its `utcDateScheduledForErasureSince` to `NULL`, because Trilium would erase the copy otherwise.
3.  If attachments were copied, replace their IDs in the content, in the [forms that a revision uses](#attachments-in-revisions), and store the result as the content of the revision. Without attachments, the revision uses the blob of the note.
4.  Write the entity changes of all new rows, [in this order](Entity%20changes.md?bookmark=writing-an-entity-change): the blob, the revision, and then the attachments.

A revision doesn't change the note, so the dates of the note stay the same.

### Importing earlier versions

To convert a document with a history, write the last version as the note, and each earlier version as a revision:

| Column | Value |
| --- | --- |
| `title`, `type`, `mime`, `blobId` | Those of this version. The content refers to [its own copies](#attachments-in-revisions) of the attachments. |
| `dateLastEdited`, `utcDateLastEdited` | When this version was written |
| `dateCreated`, `utcDateCreated` | When the next version replaced it |
| `utcDateModified` | The current time |
| `source` | `auto`, or `manual` for a version that the user named, with the name in `description` |