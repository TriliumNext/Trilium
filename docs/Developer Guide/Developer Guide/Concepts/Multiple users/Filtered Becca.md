# Filtered Becca
The server has one [Becca](../Cache.md) with all notes. When a member's [scope](Acting%20user.md) reads it, it hides what they can't see. Code that uses `becca` and the properties of `BNote` therefore needs no check of its own. The filter is in `packages/trilium-core/src/becca/note_visibility.ts`.

## What a member sees

*   `root`
*   the system notes, except those of the tools for admins (`ADMIN_ONLY_NOTE_IDS`, such as the SQL console and the backend log)
*   the task states, including those that an admin added, because notes of all users refer to them
*   the notes that they own or were given access to, and everything below these notes

Admins and system scopes see everything.

## The view of a member

`getNoteView()` returns the `NoteView` of the acting user, or `null` if nothing is hidden. It is `null` for admins, for system scopes, and always on a server without members. In that last case it returns before it looks at the scope, so a single user pays nothing for the filter.

A view contains the set of the note IDs that the user can see. It is calculated once and kept until `invalidateNoteVisibility()` is called. This happens when:

*   a note or a branch is added or removed
*   the owner of a note changes
*   a grant changes
*   a user changes

Any other change of a note keeps the views. On a large database, calculating a view takes a few milliseconds for each member.

A view also adds two things that aren't in the database:

*   **The home of the member** appears as the first child of `root`, through a virtual branch. It is stored below the _Users_ note, which members can't see.
*   **_Shared with me_** (`_sharedWithMe`) appears as the second child. It is a virtual note that lists every visible note without a visible parent in the tree. Without it, a note that is shared from the middle of somebody's tree would have no place.

## Filtered and unfiltered names

| Filtered: for everything that a user gets | Unfiltered: for the work of the Becca itself |
| --- | --- |
| `becca.notes`, `becca.getNote()` | `becca.allNotes` |
| `becca.branches` | `becca.allBranches` |
| `becca.attributes` | `becca.allAttributes` |
| `becca.childParentToBranch` | `becca.allChildParentToBranch` |
| `note.parents`, `note.children` | `note.allParents`, `note.allChildren` |
| `note.parentBranches` | `note.allParentBranches` |
| `note.targetRelations` | `note.allTargetRelations` |

A hidden note looks like a missing one: `becca.getNote()` returns `null`. A branch is visible only if both of its notes are.

The unfiltered names are for work that must know every note, for example:

*   keeping the Becca the same as the database
*   inheritance of attributes and templates
*   deciding whether a note still has a parent, before it is deleted
*   checking whether an ID is already used

> [!WARNING]
> Never return something that you read through an `all…` name to a user.

`note.ownedAttributes` isn't filtered, since a user who sees a note also sees its attributes. A relation can therefore contain the ID of a note that the user can't see.

## What the filter doesn't cover

| Data | How it is protected |
| --- | --- |
| Revisions and attachments | `becca.getRevision()`, `becca.getAttachment()` and similar functions check the note |
| Blobs | `becca.getBlob()` checks nothing. Get the content through its note, attachment or revision. |
| Deleted notes | They aren't in the Becca. `becca.canSeeDeletedNote()` allows only their owner and admins. |
| Raw SQL | Nothing. See the next section. |

### Raw SQL

A query reads the database and knows nothing about users. If its rows reach a user, filter them:

```typescript
const rows = getSql().getRows<RecentChange>(query);
const visible = rows.filter((row) => becca.canSeeNote(row.noteId));
return visible.slice(0, LIMIT);
```

Apply the limit after the filter. With `LIMIT` in the query, the notes of other users would use up the places, and the member would get a list that is too short or empty.

This covers rows that belong to a note. Counts and totals show something about hidden notes too, so they belong behind an [admin check](Adding%20a%20feature.md).

## Search

A search starts from the notes of the view, so its expressions work as before. Two parts differ:

*   Caches that are built from all notes, such as the set of all notes, have to use the view for a member.
*   Searches with regular expressions are only for admins, because an expensive one stops the server for everybody.