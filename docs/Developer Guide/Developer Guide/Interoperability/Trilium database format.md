# Trilium database format
A Trilium document is one SQLite database, usually the file `document.db`. All the notes are in it, with their content, their attachments and their history, together with the settings and the records that synchronization needs. These pages describe version 250 of the database and version 42 of the synchronization protocol, as implemented in Trilium v0.110.0. They explain how a program reads a document, and how it creates or changes one while Trilium is closed. For a database of another version, see [Versions](#versions). The [Version change log](Trilium%20database%20format/Version%20change%20log.md) lists what changed after this release.

> [!TIP]
> A program that works with a running Trilium doesn't need the database. Use [ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi), the REST API of Trilium, instead. The database format is for programs that work without Trilium: converters, recovery and archiving tools, and other applications that open Trilium documents.

## Where to start

| Goal | Pages |
| --- | --- |
| Export or show the notes | [Reading a database](Trilium%20database%20format/Reading%20a%20database.md) and [Attributes](Trilium%20database%20format/Attributes.md), then the page of each [note type](Trilium%20database%20format/Note%20types.md) that matters. Three lists show what is easy to miss: [Attributes that a reader needs](Trilium%20database%20format/Attribute%20reference.md?bookmark=attributes-that-a-reader-needs), [Options that a reader needs](Trilium%20database%20format/Options.md?bookmark=options-that-a-reader-needs) and [User data in built-in notes](Trilium%20database%20format/Built-in%20notes.md?bookmark=user-data-in-built-in-notes). |
| Read protected notes | [Reading a database](Trilium%20database%20format/Reading%20a%20database.md), [Attributes](Trilium%20database%20format/Attributes.md), [Note types](Trilium%20database%20format/Note%20types.md) and [Protected notes](Trilium%20database%20format/Protected%20notes.md) |
| Add or change notes | [Writing to a database](Trilium%20database%20format/Writing%20to%20a%20database.md) |
| Create a new document | [Creating a database](Trilium%20database%20format/Writing%20to%20a%20database.md?bookmark=creating-a-database) |
| Check the result of a program | [Testing a program](Trilium%20database%20format/Writing%20to%20a%20database.md?bookmark=testing-a-program) |
| Adapt a program to a later version of Trilium | [Version change log](Trilium%20database%20format/Version%20change%20log.md) |
| Recover deleted or lost notes | [Reading deleted rows](Trilium%20database%20format/Deleting%20and%20erasing.md?bookmark=reading-deleted-rows) and [Problems in the data](Trilium%20database%20format/Reading%20a%20database.md?bookmark=problems-in-the-data). For the mobile app and the standalone version, also [A document inside a browser](Trilium%20database%20format/Database%20file.md?bookmark=a-document-inside-a-browser). |
| Preserve a document for a long time | [Preserving a document](Trilium%20database%20format/Reading%20a%20database.md?bookmark=preserving-a-document) |
| Give a copy to somebody else | [Giving a copy to somebody else](Trilium%20database%20format/Database%20file.md?bookmark=giving-a-copy-to-somebody-else) |

## The pages

**The database**

*   [Database file](Trilium%20database%20format/Database%20file.md): the files, how to open them, and how to recognize a Trilium database.
*   [Values](Trilium%20database%20format/Values.md): how identifiers, dates and booleans are written.
*   [Tables](Trilium%20database%20format/Tables.md): the complete schema.
*   [Version change log](Trilium%20database%20format/Version%20change%20log.md): what changed after Trilium v0.110.0.

**The data model**

*   [Notes and branches](Trilium%20database%20format/Notes%20and%20branches.md): the notes and their tree.
*   [Sorted children](Trilium%20database%20format/Sorted%20children.md): how the children of a note with the label `sorted` are ordered.
*   [Attributes](Trilium%20database%20format/Attributes.md): labels and relations, and how notes inherit them.
*   [Content storage](Trilium%20database%20format/Content%20storage.md): content, attachments and revisions.
*   [Protected notes](Trilium%20database%20format/Protected%20notes.md): the encryption.
*   [Deleting and erasing](Trilium%20database%20format/Deleting%20and%20erasing.md): what happens to removed data.
*   [Entity changes](Trilium%20database%20format/Entity%20changes.md): the records for synchronization.
*   [Options](Trilium%20database%20format/Options.md): the settings and the state of the document.
*   [Built-in notes](Trilium%20database%20format/Built-in%20notes.md): the notes that Trilium creates itself.

**Working with a database**

*   [Reading a database](Trilium%20database%20format/Reading%20a%20database.md): the steps and the SQL statements for a reader, file names, damaged data, and how to preserve a document.
*   [Writing to a database](Trilium%20database%20format/Writing%20to%20a%20database.md): the rules, all kinds of changes, a new document, and how to test the result.

**The content of notes**

*   [Note types](Trilium%20database%20format/Note%20types.md): all types with their MIME types, and a page for each format.
*   [Links and embeds](Trilium%20database%20format/Note%20types/Links%20and%20embeds.md): how content refers to notes, attachments, places and web pages.
*   [Calendars, tasks and reminders](Trilium%20database%20format/Calendars%2C%20tasks%20and%20reminders.md): the labels with dates and states, and the conversion to iCalendar.
*   [Attribute reference](Trilium%20database%20format/Attribute%20reference.md): every attribute name with a meaning.
*   [Option reference](Trilium%20database%20format/Option%20reference.md): every option.

## The data model

A [branch](Trilium%20database%20format/Notes%20and%20branches.md) connects a note to one of its parents, an [attribute](Trilium%20database%20format/Attributes.md) is a named value of a note, an [attachment](Trilium%20database%20format/Content%20storage.md?bookmark=attachments) is a file or a picture that belongs to a note, and a [revision](Trilium%20database%20format/Content%20storage.md?bookmark=revisions) is an earlier version of a note. The tables `notes`, `branches`, `attributes`, `attachments` and `revisions` describe the notes, and `blobs` contains their content:

```mermaid
erDiagram
    notes ||--|{ branches : "noteId: has parents through"
    notes |o--o{ branches : "parentNoteId: has children through"
    notes ||--o{ attributes : "noteId: has"
    notes |o--o{ attributes : "value: is the target of a relation"
    notes ||--o{ revisions : "noteId: has"
    notes |o--o{ attachments : "ownerId: has"
    revisions |o--o{ attachments : "ownerId: has"
    notes }o--|| blobs : "blobId: has the content"
    revisions }o--|| blobs : "blobId: has the content"
    attachments }o--|| blobs : "blobId: has the content"
```

The database has no foreign keys. The columns below connect the tables, and a program must keep them consistent itself:

| Column | Refers to | Details |
| --- | --- | --- |
| `branches.noteId`, `branches.parentNoteId` | `notes.noteId` | Every note has one branch or more. The parent of the branch of `root` is `none`, which isn't a note. |
| `attributes.noteId` | `notes.noteId` | The note that has the attribute |
| `attributes.value` | `notes.noteId` | Only for relations, whose `type` is `relation`. For labels, the value is any text. |
| `revisions.noteId` | `notes.noteId` | The note of which the revision is an earlier version |
| `attachments.ownerId` | `notes.noteId` or `revisions.revisionId` | A note or a revision. No column shows which of the two it is. |
| `notes.blobId`, `revisions.blobId`, `attachments.blobId` | `blobs.blobId` | Several rows can share one blob |
| `entity_changes.entityId` | The primary key of the table that `entityName` names | One row for each row of the synchronized tables, and for most of the [erased rows](Trilium%20database%20format/Entity%20changes.md?bookmark=removed-rows). In the rows with the name `note_reordering`, it is the ID of a parent note: see [The order of children](Trilium%20database%20format/Entity%20changes.md?bookmark=the-order-of-children). |

Content also refers to notes and attachments, for example through a link in a text note: see [Links and embeds](Trilium%20database%20format/Note%20types/Links%20and%20embeds.md).

The other tables have settings, access tokens, notifications and the state of one device. The page [Tables](Trilium%20database%20format/Tables.md) lists them all.

## Terms

*   **Document**: everything that is in one Trilium database.
*   **Demo document**: a new document with the [example notes](https://docs.triliumnotes.org/user-guide/advanced-usage/database/demo-notes) that Trilium offers in its setup. Many examples on these pages come from it.
*   **Live row**: a row whose `isDeleted` is `0`. A **deleted** row has `1`, and an **erased** row is no longer in its table. For more information, see [Deleting and erasing](Trilium%20database%20format/Deleting%20and%20erasing.md).
*   **Device**: one installation of Trilium with its own copy of the document. It is a desktop app, a server, the mobile app, or the _standalone version_, which runs completely in a browser. When several devices synchronize a document, one installation is the _synchronization server_, and the others synchronize with it.
*   **Label** and **relation**: the two kinds of [attributes](Trilium%20database%20format/Attributes.md). On these pages, `#color=red` is the label `color` with the value `red`, `#archived` is the label `archived` with an empty value, and `~template` is a relation. The `#` and the `~` aren't part of the name in the database, nor are the quotes part of the value in `#sorted="title desc"`.
*   **Reader** and **writer**: a program that reads or writes the database, other than Trilium.

The words _must_ and _must not_ mark what a program has to do so that Trilium, or another device that synchronizes, accepts the database. The word _should_ marks advice.

## Notation

The computations are written in a notation that belongs to no programming language:

*   `a || b`: the bytes or characters of `a`, followed by those of `b`
*   `utf8(x)`: the text `x` as bytes, in UTF-8 without a byte order mark
*   `sha1(x)`, `sha256(x)`, `sha512(x)`: the hash of the bytes `x`, as bytes (FIPS 180-4)
*   `hmac_sha256(key, x)`: the HMAC-SHA-256 of the bytes `x`, as bytes (RFC 2104)
*   `base64(x)`: the bytes `x` in Base64, with the standard alphabet, with `=` as padding, and without line breaks (RFC 4648, section 4)

When one of these functions gets text instead of bytes, the bytes are the UTF-8 encoding of the text. The SQL examples have parameters that start with a colon, such as `:noteId`.

The names of JSON fields are case-sensitive, so write them exactly as these pages show them. A reader must ignore unknown fields, and a writer that changes JSON must keep them.

## Versions

The [option](Trilium%20database%20format/Options.md) `dbVersion` has the version of the database as a decimal number. A program must check it first:

*   **250**: these pages apply.
*   **249**: these pages apply as well. Only four [indexes](Trilium%20database%20format/Tables.md?bookmark=indexes) differ.
*   **Lower**: the database was last opened by an earlier version of Trilium. These pages don't describe it. Open it once with Trilium v0.110.0, which updates every database of version 214 or later to version 250. A database with a lower version than 214 must be opened with Trilium v0.60.4 first.
*   **Higher**: the database was last opened by a later version of Trilium. A reader can try to read it: from version 219 to version 250, none of the tables `notes`, `branches`, `attributes`, `blobs`, `attachments` and `revisions` lost or renamed a column. But the database can contain unknown note types and values. A writer must not write to it.

When a new version of Trilium opens a database, it changes the tables to its own version. Trilium calls this a _migration_. An earlier version then refuses the database, and there is no way back, except through a backup. Before a migration, a desktop app and a server write a [backup](Trilium%20database%20format/Database%20file.md?bookmark=backups-and-copies) with the name `backup-before-migration`, or `backup-before-migration-v060` for a database of version 214. Its folder and its extension are the same as for every other backup. The mobile app and the standalone version write none.

A migration usually doesn't change the content of notes. For this reason, a database of version 250 can have content that was written by much earlier versions. The pages describe the older forms that are still valid.

When a later version changes the format, the pages name the first version with the change, as in "since version 250" or "since v0.111.0". The [Version change log](Trilium%20database%20format/Version%20change%20log.md) lists all of these changes, with links to the sections that describe them.