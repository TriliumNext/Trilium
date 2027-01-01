# Access to notes
Two things give a member access to a note: they own it or a note above it, or somebody gave them a **grant** for it or a note above it. The rules are in `packages/trilium-core/src/services/permission_service.ts`, and in `packages/trilium-core/src/becca/note_visibility.ts` for the [Becca](Filtered%20Becca.md).

## Owners

`createNewNote()` writes the acting user to the `ownerId` of a new note. Always create notes with it: a note that is saved with `new BNote()` and without `ownerId` gets no owner, and belongs to the primary admin after the next start.

*   A note that a user creates below a shared note belongs to that user. The owner of the shared note still sees and changes it, because they own a note above it.
*   A copy belongs to whoever makes it, also with everything below.
*   The owner doesn't change when a note is moved.

## Grants

A grant is a row of `note_permissions` with a note, a user or a group, and `canRead` and `canWrite`. The interface calls them _Can view_ and _Can edit_.

*   A grant covers everything below the note, also what is added later. There is no way to exclude a note below it.
*   If several grants apply, the highest one counts. The right to write includes the right to read.
*   A note with several parents gets access through each of them.

Only the owner of the note itself and admins can manage its grants. A user who only owns a note above it can't. Grants aren't possible on `root`, system notes, homes, hidden notes, launch bars and the _Users_ note, as they would give access to all notes of a user, or of everybody.

| Route | For | Purpose |
| --- | --- | --- |
| `GET /api/notes/:noteId/access` | Owner, admins | The owner, the grants, and the users who can get one |
| `PUT /api/notes/:noteId/access/:userId` | Owner, admins | Gives or changes access |
| `DELETE /api/notes/:noteId/access/:userId` | Owner, admins | Removes the grants of the user on this note. Access through a note above it stays. |
| `/api/notes/:noteId/permissions`, `/api/permissions` | Admins | The grants as rows, with groups |

The first three belong to the _Access..._ dialog. They answer with "not found" when the caller can't see the note.

## How access is calculated

For a user and a note:

1.  An admin can do everything.
2.  A deleted or missing note gives no access.
3.  The owner of the note, or of any note above it, can read and write.
4.  Otherwise, the grants on the note and on all notes above it count, for the user and for their groups.
5.  Without any, there is no access.

"Above" follows every parent of a note, with one exception: the bookmarks and the launch bar of a user. They only contain shortcuts, so owning them gives no access to the notes in them. `isPersonalShortcutContainer()` recognizes these containers, and `PERSONAL_SHORTCUT_CONTAINER_GLOBS` does the same in SQL.

```mermaid
flowchart TD
    A["Project<br>owner: Alice<br>grant: Bob can edit"] --> B["Plan<br>owner: Alice"]
    A --> C["Minutes<br>owner: Bob"]
    C --> D["Draft<br>owner: Carol"]
    E["Bob's bookmarks"] -.-> F["Report<br>owner: Alice<br>grant: Bob can view"]
```

In this example, with Dave as a fourth user:

*   Alice can change all five notes: she owns _Project_ and _Report_, and everything else is below _Project_.
*   Bob can change _Project_, _Plan_, _Minutes_ and _Draft_. He can only read _Report_, although it is in his bookmarks.
*   Carol, who has no grant, sees only her own _Draft_.
*   If Alice removes the grant on _Project_, Bob keeps _Minutes_, because it is his, and _Draft_, because it is below _Minutes_.
*   Dave sees nothing. If he is an admin, he sees and changes everything.

## Who can do what

| Action | Needs |
| --- | --- |
| Read a note, its attributes, attachments and revisions | Read access |
| Change the note, and add, move or remove notes below it | Write access |
| Change a [script](Trust%20in%20scripts.md) | To own the note itself |
| Place a note somewhere (move or clone) | Write access to the note and to the new parent, and the rule below |
| Bookmark a note | Read access |
| Manage grants | To own the note itself |
| Publish the note, or stop it | To own the note itself |
| Change the attributes in the next table | To own the note itself |
| Set a relation that [starts a backend script](Trust%20in%20scripts.md) of somebody else, such as `~searchScript` | Admin only |
| See or restore a deleted note | To own the note itself |
| Change a system note | Admin only |

Admins can do all of these.

Some attributes need more than write access, because they publish a note or make it the place for the notes of its owner:

| Attributes | Effect |
| --- | --- |
| All that start with `share` and a capital letter, such as `shareAlias` or `shareCredentials` | How the note is published |
| `customRequestHandler`, `customResourceProvider` | What the server answers under `/custom` |
| `inbox`, `clipperInbox`, `calendarRoot`, `searchHome`, `sqlConsoleHome`, `llmChatHome` and those for a workspace, such as `workspaceInbox` | Where new notes go |

`isOwnerOnlyAttribute()` in `battribute.ts` has the list. It also covers an attribute with the prefix `child:`.

### Placing the note of another user

Ownership of a folder covers what is in it. If Bob could clone _Plan_ into a folder of his own, he would own _Plan_ through that folder, and would keep it after Alice removes his grant.

For this reason, a user who doesn't own a note can place it only where nobody new becomes an owner of it or of a note above it. `canPlaceNote()` compares the owners above the note with those above the new parent. In the example, Bob can move _Plan_ to other notes of Alice in _Project_, but not into _Minutes_, which is his.

The owner of a note can place it anywhere they can write.

## After a change of access

`grantPermission()`, `revokePermission()`, `setUserAccess()` and `revokeUserAccess()` do everything that is necessary. Code that changes access in another way, such as a future interface for groups, must do the same for every affected user:

1.  `permissionService.clearPermissionCache()`, which also discards the views of the Becca.
2.  `ws.reloadFrocaForUser()`, which has the clients of the user load the notes again, and checks the [editing sessions](Collaborative%20editing.md) of the user.

## Asking for the access

*   For the acting user, use the Becca: `becca.getNote()` returns `null` for a hidden note, `becca.canSeeNote()` and `becca.canWriteNote()` answer the question, and `becca.ensureCanWriteNote()` throws an error.
*   For another user, or without a scope, use `permissionService.canUserAccessNote()` and `canUserWriteNote()`.

The two agree on the notes of users. They differ on `root` and the system notes, which every member can see in the Becca, while `permissionService` knows only owners and grants.