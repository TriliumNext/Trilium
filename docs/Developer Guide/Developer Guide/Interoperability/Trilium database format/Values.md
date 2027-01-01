# Values
Identifiers, dates and booleans have the same few forms in all tables.

## Storage classes

SQLite doesn't enforce the declared type of a column. Trilium writes these storage classes, and another program must write the same:

| Kind of value | Storage class | Example |
| --- | --- | --- |
| Identifiers, names, titles, dates, JSON | `TEXT`, in UTF-8 | `aBcDeFgHiJkL` |
| Booleans, in columns whose names start with `is` | `INTEGER`, `0` or `1`. The only exception is `isSetup` in the [local table](Tables.md?bookmark=local-tables) `user_data`, which is the text `true` or `false`. | `1` |
| Positions and counters | `INTEGER` | `20` |
| The content of a blob | `TEXT` or `BLOB`: see [Storage classes of content](Content%20storage.md?bookmark=storage-classes-of-content) |  |

> [!WARNING]
> Trilium can't open a database in which a column of `notes`, `branches` or `attributes` has a `BLOB`. With a `BLOB` in a text column of `attachments`, it can't show the attachments of the note. Many libraries store a sequence of bytes as a `BLOB`, so pass titles, names and values as text. Write a boolean column as an integer: Trilium reads the text `false` as true.

A `NULL` appears only in the columns that the [schema](Tables.md?bookmark=the-schema) declares without `NOT NULL`.

The values of [options](Options.md?bookmark=values) and of [labels](Attributes.md?bookmark=values) are always text, including numbers and booleans. A boolean option is `true` or `false`, and not `1` or `0`.

## Identifiers

| Identifier | Form | Example |
| --- | --- | --- |
| `noteId`, `attributeId`, `attachmentId`, `revisionId`, `etapiTokenId` | 12 random characters from `0-9`, `A-Z` and `a-z` | `VIpLOZji7LsJ` |
| `noteId` of a [built-in note](Built-in%20notes.md) | A fixed name. All of them start with `_`, except `root`. | `_hidden` |
| `noteId` of a [library from the public list of Excalidraw](Built-in%20notes.md?bookmark=excalidraw-libraries) | `canvasLibrary_`, the path of the library, `_` and a digest of the path | `canvasLibrary_childishgirl_aws_architecture_icons_10xl97r` |
| `attributeId` of an attribute that Trilium gives to a built-in note | Usually the note ID, `_`, `l` for a label or `r` for a relation, and the name of the attribute | `_lbToday_liconClass` |
| `branchId` | `parentNoteId`, `_` and `noteId` | `root_VIpLOZji7LsJ` |
| `blobId` | 20 characters, computed from the content: see [Blob IDs](Content%20storage.md?bookmark=blob-ids) | `z4PhNX7vuL3xVChQ1m2A` |
| `deleteId` | Text that marks the rows which were deleted together, usually 10 random characters from `0-9`, `A-Z` and `a-z`. For a [bulk action](Note%20types/Saved%20searches.md?bookmark=bulk-actions), `searchbulkaction-` is in front of them. Some branches that the [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) deleted have `cycle-autofix`, `missing-parent` or `parent-is-search`. Rows with one of these fixed values don't belong together. | `uiVuiiXTjf` |

*   Identifiers are case-sensitive.
*   Don't split a `branchId` to find the two notes. Both note IDs can contain `_`. Read the columns `parentNoteId` and `noteId` instead.

### Choosing an ID

*   Create a random identifier with a cryptographic random generator, and check that neither the table nor `entity_changes` has it yet. In `entity_changes`, look for the `entityName` and the `entityId` together, because the index starts with the `entityName`.
*   A program can also choose the ID of a note that it creates. The ID must have 4 to 128 characters from `0-9`, `A-Z`, `a-z` and `_`, because Trilium recognizes links in content only with these characters. Don't start it with `_`: these IDs belong to Trilium. Never use the ID `none`, which marks that [`root` has no parent](Notes%20and%20branches.md?bookmark=the-tree). Use an ID without any `_` if you can, because two different pairs of notes can otherwise [need the same `branchId`](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note).

## Dates and times

Trilium writes a date and time in one of two forms, depending on the name of the column:

| Columns | Form | Example |
| --- | --- | --- |
| Names that start with `utc`, and `raisedAt`, `dueAt` and `nextAttemptAt` | UTC, with `Z` at the end | `2026-12-26 10:01:58.669Z` |
| `dateCreated`, `dateModified`, `dateLastEdited` | Local time, with the offset from UTC at the end, without a colon | `2026-12-26 12:01:58.669+0200` |

The date and the time are separated by one space, and the time has milliseconds. Always write exactly these forms. Trilium compares UTC dates as text, so a date in another form sorts wrongly. Synchronization also refuses such a date in `raisedAt`, `utcDateCreated` and `utcDateModified` of the four [tables of notifications](Tables.md?bookmark=notifications) that it sends to other devices.

Where a table has both forms, they usually name the same moment, apart from some milliseconds. The local form is the time that the user saw on the clock. On a server, it comes from the clock of the browser, so the two differ when one of the clocks is wrong. An import or another program can also set one of the two alone. For comparing dates, always use the UTC form.

A reader must also accept a UTC date without milliseconds, such as `2000-01-01 00:00:00Z`, and a UTC date in a local column. Both occur in older rows of `blobs`. When the [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) has to create a blob for a note without one, it writes the date of this example into both columns.

Dates in the values of labels have other forms. See [Dates and times in labels](Calendars%2C%20tasks%20and%20reminders.md?bookmark=dates-and-times-in-labels) for events, tasks and reminders, such as `#startDate`, and [Definitions](Attributes.md?bookmark=definitions) for the labels that a definition describes.

## Text

Titles, names and [text content](Content%20storage.md?bookmark=text-and-binary-content) are Unicode text in UTF-8. Trilium stores them as the user entered them and doesn't normalize them, so the same visible text can have two forms, such as a composed and a decomposed `é`. Normalize both values before you compare them. Only the [hash of a row](Entity%20changes.md?bookmark=the-hash-of-a-row) is computed over normalized text.

A title is plain text, not HTML: `<b>` in a title is these three characters.