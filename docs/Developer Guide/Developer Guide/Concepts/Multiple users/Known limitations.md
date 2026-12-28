# Known limitations
This page lists what doesn't work yet or is a deliberate compromise with [several users](../Multiple%20users.md). Check it before you report or fix a problem. What users notice is also in the [User Guide](https://docs.triliumnotes.org/user-guide/setup/server/multi-user).

## Not built yet

*   **Groups.** The tables exist and grants for groups count, but there is no interface and no API for them.
*   **[Synchronization](External%20access%20and%20sync.md) with several users.** It is off.
*   **Shortcuts to shared notes.** A user can't clone a shared note into their own notes, because it would make them an owner of it ([#12822](https://github.com/TriliumNext/Trilium/issues/12822)). A clone that only shows the note, like a bookmark, is planned.
*   **OpenID Connect and a second factor** for other users than the primary admin.
*   **Moving the content of the system notes.** When the second user is added, the primary admin gets a new launch bar and new notes for searches and AI chats. What they had before stays in the system notes.
*   **A way to approve a script of a deleted user**, other than duplicating it.
*   **The author of a change.** `entity_changes.userId` isn't filled for new changes, so there is no history of who changed what.

## Shared by all users

*   The [protected session](Preferences%20and%20notifications.md) and the key of the protected notes.
*   Whether a branch is expanded in the tree. It is stored in the branch, and the route writes it with SQL and without a check of the access.
*   The custom sound of notifications.
*   The limits for reminders: at most 100 shown reminders, and 20 new ones in a minute. A user with many reminders can delay those of others.
*   How a bookmark opens, and whether it is shown as a folder. This is stored in the note.
*   The settings of the global note map, and the task states. Only admins can change them.

## What users can find out about hidden notes

These are known and small. They need the right guess or a second user who works at the same time:

*   The ID of a blob is a hash of its content. A user who saves a content that already exists gets no entity change for the blob, so they learn that somebody has the same content.
*   The text for the full-text search contains the prefixes of all branches of a note and its inherited attributes, also those from notes that the user can't see. A search shows whether they contain a word.
*   The ID of an erased branch contains the IDs of both notes.
*   Clients of members get the ID of every change and the state of the synchronization. They can see that others are working, but not on what.
*   Somebody who publishes a note also publishes what others created below it.

## Scripts

*   Styles, themes and icon packs are judged by who can edit them now. What an editor changed there takes effect after they lose their access.
*   A member can add `~inherit` or `~template` to their own published note, with a note that has `#share…` labels.
*   Handlers under `/custom` run with the rights of the server, whoever calls them.
*   A member can start the `~searchScript` of an admin.
*   With `noAuthentication`, all requests act for the server. Only scripts that belong to admins run then.
*   If a server goes back to a single user, a desktop app that synchronizes with it receives the scripts of the deleted users, but not the information that they are untrusted.

## Interface

*   On a note that the user can only view, some menu items still offer changes. The server refuses them with a message.
*   A member doesn't get attributes that a shared note inherits from notes above it which they can't see, such as an icon.
*   A notification that was created while there was a single user has no recipient, so all admins see it.

## To decide before the release

*   `SYNC_VERSION` wasn't raised, although instances without the new columns can't read some of the synchronized rows.
*   A server has no explicit mode for a single or for several users. The parts start to apply on their own, as described in _When the rules apply_ in [Multiple users](../Multiple%20users.md).