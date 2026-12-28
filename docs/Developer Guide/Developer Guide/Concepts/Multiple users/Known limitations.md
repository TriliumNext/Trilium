# Known limitations
This page lists what doesn't work yet or is a deliberate compromise with [several users](../Multiple%20users.md). Check it before you report or fix a problem. What users notice is also in the [User Guide](https://docs.triliumnotes.org/user-guide/setup/server/multi-user).

## Not built yet

*   **Groups.** The tables exist, grants for groups count, and admins can give a group access through `/api/permissions`. There is no interface for groups, and no API to create one or to add members.
*   **[Synchronization](External%20access%20and%20sync.md) with several users.** It is off.
*   **Shortcuts to shared notes.** A user can't clone a shared note into their own notes, because it would make them an owner of it ([#12822](https://github.com/TriliumNext/Trilium/issues/12822)). A clone that only shows the note, like a bookmark, is planned.
*   **OpenID Connect and a second factor** for other users than the primary admin.
*   **Moving the content of the system notes.** When the second user is added, the primary admin gets a new launch bar and new notes for searches and AI chats. What they had before stays in the system notes.
*   **A way to approve a script of a deleted user**, other than duplicating it.
*   **The author of a change.** New rows of `entity_changes` have no `userId`, and the next start fills in the primary admin. The column therefore doesn't show who changed what.

## Shared by all users

*   The [protected session](Preferences%20and%20notifications.md) and the key of the protected notes.
*   Whether a branch is expanded in the tree. It is stored in the branch, so whoever can see the branch changes it for everybody.
*   The custom sound of notifications.
*   The limits for reminders: at most 100 shown reminders, and 20 new ones in a minute. A user with many reminders can delay those of others.
*   How a bookmark opens, and whether it is shown as a folder. This is stored in the note.
*   The settings of the global note map, and the task states. Only admins can change them.

## What users can find out about hidden notes

These are known. Most of them need the right guess:

*   The ID of a blob is a hash of its content. If a user saves content that already exists, their note uses the existing blob. Its date is older than their note, which shows that somebody has the same content, and since when.
*   A search for an exact word, such as `=word`, finds a note by the prefixes of all its branches and by all its inherited attributes, also those from notes that the user can't see. The other kinds of search leave them out.
*   `note.labelCount`, `note.attributeCount` and similar properties count the inherited attributes that the user can't see, and the similar notes are chosen with them.
*   When a branch is erased, all clients get its ID, which contains the IDs of both notes.
*   Clients of members get the ID of every change, so they can see that others are working, but not on what. They also get a message when the protected session starts or ends.
*   Somebody who publishes a note also publishes what others created below it. This shows it to everybody.

## Scripts

*   Styles, themes and icon packs are judged by who can edit them now. What an editor changed there takes effect after they lose their access.
*   Only the owner can set `#share…` labels on a published note, but somebody who can edit it can go around this. They add `~inherit` or `~template` with a published note of their own that has these labels.
*   Handlers under `/custom` run with the rights of the server, whoever calls them.
*   A backend script that a member starts through a [relation of an admin](Trust%20in%20scripts.md) sees only the notes of that member through the API, but its SQL queries read and write everything. `api.originEntity` can come from the member, so the script must not trust its title, content or attributes.
*   A relation that an admin sets on a note also starts the script for the notes that inherit from it. A member who can see a template with `~runOnNoteChange` starts the script by using that template.
*   With `noAuthentication`, all requests act for the server. If there are members, only scripts that belong to admins run then.
*   If a server goes back to a single user, a desktop app that synchronizes with it receives the scripts of the deleted users, but not the information that they are untrusted.

## Interface

*   On a note that the user can only view, some menu items still offer changes. The server refuses them with a message.
*   A member doesn't get attributes that a shared note inherits from notes above it which they can't see, such as an icon.
*   A notification that was created while there was a single user has no recipient, so all admins see it.

## To decide before the release

*   `SYNC_VERSION` wasn't raised, although instances without the new columns can't read some of the synchronized rows.
*   A server has no explicit mode for a single or for several users. The parts start to apply on their own, as described in _When the rules apply_ in [Multiple users](../Multiple%20users.md).