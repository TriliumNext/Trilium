# Write checks
Every change of a note, a branch, an attribute, an attachment or a revision is checked in the entity itself. Routes, ETAPI, scripts, importers and AI tools all save through the entities, so none of them can skip the check. The base is `ensureWritable()` in `packages/trilium-core/src/becca/entities/abstract_becca_entity.ts`.

The check runs in `save()`, when content is written, and when an entity is marked as deleted. Admins and system scopes always pass, and so does everybody on a server without members.

## Which note is checked

Each entity names the note that the user must be able to write, in `getWriteAccessNoteId()`:

| Entity | Note |
| --- | --- |
| Note | The note itself |
| Branch | The parent |
| Attribute | Its note |
| Attachment | Its note, or the note of its revision |
| Revision | Its note |

Members can only read system notes. Two of them are exceptions, `_share` and `_userHidden`: everybody can place notes below them. A branch there is checked with the note that is placed. When you check a parent yourself, use `becca.ensureCanAddChildNotes()`, which knows these two.

## Additional checks

| Check | Refuses | Reason |
| --- | --- | --- |
| `becca.ensureCanPlaceNote()` | A clone or a move that would make somebody a new owner through the parent | See [Access to notes](Access%20to%20notes.md) |
| New branch: write access to the note too | A clone of a note that the user can only read | The clone could make the note writable |
| `becca.ensureCanShareNote()` | Publishing a note of another user | It makes the note visible to everybody |
| `isOwnerOnlyAttribute()` | Attributes such as `#shareAlias` or `#inbox` on a note of another user | They publish the note, or redirect new notes |
| `startsForeignScript()` | A relation that starts a backend script of another user, such as `~searchScript` or `~runOnNoteChange` | The script runs with the rights of the server. See [Trust in scripts](Trust%20in%20scripts.md) |
| Script notes | A change of a script by anybody but its owner and admins | It would run with the rights of others. See [Trust in scripts](Trust%20in%20scripts.md) |
| Target of a relation | A relation to a note that the user can't see | It would show that the note exists |
| `ensureKeyIsFree()` | A new entity with the ID of an existing or deleted one | It would overwrite something the user can't see |
| `isReservedNoteId()` | A new note with an ID that Trilium derives for itself, such as `home_…` | It would take the place of the notes of another user |

A bookmark is the exception among the clones: it only needs read access, since it gives no access to anybody.

## Deleting

Deleting a note removes entities that the user couldn't change on their own, such as relations of other users that point to it. `isBeingDeleted` marks a note while this happens, and its parts aren't checked again. `isBeingRestored` does the same when a note is restored.

When a member removes a shared note from a place, only that branch goes. The note itself stays as long as it has another parent, including one that the member can't see.

## When a write is refused

The check throws a `ForbiddenError`, which a route turns into the status 403. Three things follow from it.

**The entity goes back to its stored state.** The entity in memory already has the new values when `save()` refuses them. `restoreEntity()` reads that single entity again. It knows only about the entity that was refused. If you change an entity in several steps before `save()`, call `ensureCanChange()` first.

**The transaction is rolled back.** If it already contains entity changes, the whole Becca is loaded again, which is slow on a large database. Functions that write several entities check at the start for this reason, as `getAndValidateParent()` and `duplicateSubtree()` do.

**The user gets one message.** An `AccessRefusal` can have a reason, and the client has a translated text for each:

| `reason` | Meaning |
| --- | --- |
| `read-only-note` | The user can only view the note |
| `admin-only` | The feature is for admins |
| `foreign-note-placement` | The note can't be placed there |
| `owner-only-sharing` | Only the owner can publish the note |
| `untrusted-script` | The script can't run, or can't be changed |

The type is in `packages/commons/src/lib/server_api.ts`, and `getRefusalMessage()` in `apps/client/src/services/server.ts` chooses the text. To add a reason, add it in both and add the English text.

The interface should not offer what the server refuses. [Updates for clients](Updates%20for%20clients.md) lists what the client knows about access.

## What isn't checked

*   **Raw SQL.** `sql.execute()` and `sql.upsert()` write without any check. Save through the entity, or check first with `becca.ensureCanWriteNote()`.
*   **Other tables.** Options, notifications and tokens have [rules of their own](Preferences%20and%20notifications.md).
*   **Side effects.** Sometimes a change of a member has to update a note that they can't write. Run only that part with [`cls.runAsSystem()`](Acting%20user.md).