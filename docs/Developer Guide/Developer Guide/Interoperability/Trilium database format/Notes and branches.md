# Notes and branches
A note is a row in the `notes` table. A _branch_ is a row in the `branches` table, which connects the note to a parent note. A note can have several branches, so the same note can appear several times in the tree. Trilium calls such a note _cloned_. There is no original: all its branches are equal.

## The tree

In this example, the note _Recipes_ has two branches, under _Home_ and under _Archive_:

```mermaid
flowchart TD
    none([none]) -. "none_root" .-> root
    root -- "position 10" --> home[Home]
    root -- "position 20" --> archive[Archive]
    root -- "position 999999999" --> hidden[_hidden]
    home -- "position 10" --> recipes[Recipes]
    archive -- "position 10, prefix 2025" --> recipes
    recipes -- "position 10" --> soup[Soup]
```

The four notes of the user have five branches, because _Recipes_ has two parents. _Soup_ has only one branch, but it appears twice in the tree too, once under each branch of _Recipes_.

*   The top note has the ID `root`. Its branch is `none_root`, with the parent `none`. No note with the ID `none` exists.
*   The note `_hidden` is a child of `root`. It contains the [built-in notes](Built-in%20notes.md) of Trilium, such as the launch bar and the pages of the settings. The user doesn't see it in the tree. Most of what is under it can be ignored by a reader, except for [the data that users keep there](Built-in%20notes.md?bookmark=user-data-in-built-in-notes).
*   A _note path_ is the list of the note IDs from `root` to a note, joined with `/`, such as `root/hOmE12345678/rEcIpEs12345`. A note has one path for each way that leads to it.

The branches form a directed graph without cycles. A program that [walks the tree](Reading%20a%20database.md?bookmark=reading-the-tree) must expect to reach a note more than once. Stop when a note is already on the current path, because damaged data can have a cycle.

## The notes table

| Column | Type | Description |
| --- | --- | --- |
| `noteId` | Text | The primary key: see [Identifiers](Values.md?bookmark=identifiers) |
| `title` | Text | The title, as plain text. It can be empty. It is [encrypted](Protected%20notes.md) when `isProtected` is `1`. |
| `isProtected` | Integer | `1` for a [protected note](Protected%20notes.md) |
| `type` | Text | What kind of note it is, such as `text`, `code` or `file`: see [Note types](Note%20types.md) |
| `mime` | Text | The MIME type of the content. For some types it is empty, but never `NULL`. |
| `blobId` | Text | The [content](Content%20storage.md), as the key of a row in `blobs`. Every live note has one, even a note without content. |
| `isDeleted`, `deleteId` | Integer; text or `NULL` | See [Deleting and erasing](Deleting%20and%20erasing.md) |
| `dateCreated`, `utcDateCreated` | Text | When the note was created. A program can set an earlier date, for example for imported notes. |
| `dateModified`, `utcDateModified` | Text | When the row last changed: the title, the type, the MIME type, the content or the protection. Changes of attributes, branches and attachments don't count. |

The format of the content depends on the type and the MIME type. For a note of an unknown type, a program can still show the title and the children, and it must not change the content.

## The branches table

| Column | Type | Description |
| --- | --- | --- |
| `branchId` | Text | The primary key: `parentNoteId`, `_` and `noteId` |
| `noteId` | Text | The child note |
| `parentNoteId` | Text | The parent note |
| `notePosition` | Integer | The [order among the children](#the-order-of-children) of the parent |
| `prefix` | Text or `NULL` | Text that Trilium shows before the title, only for this branch, for example `2025 - Recipes`. An empty prefix is `NULL`. |
| `isExpanded` | Integer | `1` when the tree shows the children of the note under this branch. Trilium writes no entity change when the user only expands or collapses a note, so devices can have different values. |
| `isDeleted`, `deleteId` | Integer; text or `NULL` | See [Deleting and erasing](Deleting%20and%20erasing.md) |
| `utcDateModified` | Text | When the row last changed. When the user moves a note among its siblings, its own branch gets a new date. The siblings only get new positions. |

### The order of children

The children of a note are sorted by `notePosition`, from the lowest to the highest. The positions are usually multiples of 10, but any integer is valid, including a negative one. Two children can have the same position. A reader then sorts them by the `utcDateModified` of their branches, and with the same date by the `rowid`, which is the order in which the rows were inserted. Trilium normally shows them in the same order, but this depends on the index that SQLite chooses when Trilium reads the table. For this reason, a writer should give each child a position of its own.

A new child gets the highest position of its live siblings plus 10, but at least 10, so it comes last. The branch of `_hidden` doesn't count: its position is `999999999`, so that it usually stays at the end. However, when the user moves a note to `root`, Trilium counts it. This note then has the position `1000000009`, and the children that `root` gets later come after it. For this reason, a reader must not expect `_hidden` to be the last child of `root`. If the parent has the [label](Attributes.md) `newNotesOnTop`, a note that is created there comes first instead. It gets the position -10, or the lowest position minus 10 when a sibling already has a negative one. A note that is moved or cloned there still comes last.

When the parent has the label `sorted`, Trilium sorts its children and writes the result into `notePosition`, so a reader can always rely on the positions. A writer that adds, moves or renames a child of such a note must compute its position itself: see [Sorted children](Sorted%20children.md).

## Rules of the tree

A program that writes branches must keep these rules. Except for the first one, Trilium [repairs](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) a database that breaks them, but the repair moves or deletes branches:

*   The note `root` and its branch `none_root` exist, and `root` has no other live branch. Trilium can't create the two again when they are missing.
*   Every live note has at least one live branch.
*   Both notes of a live branch exist and are live. Only the branch `none_root` has a parent that doesn't exist.
*   Two notes have at most one branch between them. The form of the `branchId` makes sure of that.
*   No note is its own ancestor. Before adding a branch, check that the parent isn't the note itself or one of its descendants.
*   A note of the type `search` has no children in the database. Trilium shows the results of the search as its children.

Trilium also refuses the following changes. Nothing repairs them afterward, so a program must not make them:

*   Moving or cloning `root`, `_hidden`, `_share`, `_lbRoot`, `_lbAvailableLaunchers` or `_lbVisibleLaunchers`.
*   Adding children to a note of the type `launcher`, except for `_lbBookmarks`.
*   Creating a note directly under `_hidden`, `_lbRoot`, `_options`, a page of the settings, or a note whose ID starts with `_lbTpl`.
*   Creating a note of a type other than `launcher` under `_lbAvailableLaunchers` or `_lbVisibleLaunchers`.

## Adding a note

A new note needs these rows, in one transaction:

1.  The [blob](Content%20storage.md?bookmark=writing-content) with its content, unless a blob with the same ID exists.
2.  The row in `notes`. A new note has the same value in the two UTC dates, and the same value in the two local dates. An _imported note_, whose original comes from another program, has the dates of the original instead, including the date of the last change.
3.  The row in `branches`, with a [position](#the-order-of-children) among the children of the parent.
4.  If the content has links, images, embeds or [anchors](Note%20types/Links%20and%20embeds.md?bookmark=anchors-and-block-ids), the [derived attributes](Note%20types/Links%20and%20embeds.md?bookmark=what-a-writer-does).
5.  The [entity changes](Entity%20changes.md?bookmark=writing-an-entity-change) of the new rows, in the order of this list. When a program adds several notes, a parent comes before its children.

Some notes need more than that. A render note, for example, shows nothing without the relation `renderNote`. The pages of the [note types](Note%20types.md) describe what belongs to each of them.

If the parent note has attributes whose names start with `child:`, Trilium also [copies them](Attributes.md?bookmark=attributes-for-new-children) to each note that is created below it. A program can do the same.

## Moving and cloning a note

To clone a note into another parent, add a branch. Nothing else changes, because the note, its content and its children exist only once.

To move a note, add the new branch and [mark the old one as deleted](Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted), both in the same transaction. The new branch takes over the `prefix` and the `isExpanded` of the old one. The `branchId` contains the parent, so a branch can't be changed to another parent.

When you clone or move a note, the new branch gets the [position](#the-order-of-children) after the last child of the new parent. Under `root`, don't count the branch of `_hidden`. If the note already has a live branch there, don't add another one, because [two notes have at most one branch between them](#rules-of-the-tree).

A branch with the needed `branchId` can already be in the table, as a deleted row, because the note was under this parent before. In this case, set `isDeleted` to `0` in this row, and write the new values of `notePosition`, `prefix`, `isExpanded` and `utcDateModified`. The `deleteId` can stay, because it has no meaning in a live row. If the deleted row was already [erased](Deleting%20and%20erasing.md?bookmark=erasing), only its entity change is left, with `isErased` set to `1`. In that case, add the branch as a new row, and replace this entity change with an ordinary one.

Before you change an existing row, compare its `parentNoteId` and `noteId` with the two notes. When IDs contain `_`, another pair of notes can have the same `branchId`: the parent `area` with the child `west_item`, and the parent `area_west` with the child `item`, both need `area_west_item`. Only one of the two branches can be in the table. If the existing one is live, a program can't add the other one, and has to choose another ID for a new note. A deleted row can be replaced with the new branch, but the deleted branch can't be restored after that.

To change only the order of the children, write the new values of `notePosition`, and a single entity change [for the parent](Entity%20changes.md?bookmark=the-order-of-children).