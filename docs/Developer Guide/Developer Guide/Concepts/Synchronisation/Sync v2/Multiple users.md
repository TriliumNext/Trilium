# Multiple users
Support for several users on one server is being built on the branch `milestone/multi_user`, documented in its Developer Guide under _Concepts_ → _Multiple users_. Sync v2 is designed to fit it. This page compares the two, and lists what the branch must settle before it is merged.

## The branch today

*   All users share one database and one Becca on a trusted server. Reads are filtered to what a user can see, and every write is checked where the entity is saved.
*   Every note has an owner (`notes.ownerId`). A grant (`note_permissions`) gives access to a note and everything below it, through every parent.
*   Each browser client receives only the changes its user can see.
*   Collaborative editing orders batches of operations on the server, rejects those based on an old version, and doesn't read them.
*   **Synchronization is off as soon as there are two users** (`syncOptions.isOffForSeveralUsers()`). Users, groups, grants and preferences aren't entities; nothing filters what another instance receives; and some note IDs contain a user ID that differs on each instance.

## What matches

| Sync v2 | The branch |
| --- | --- |
| A scope is a subtree, and a note with several parents is in several | A grant covers everything below a note, through every parent |
| The table of scopes on the relay, and delivery by scope | A set of visible note IDs for each user (`NoteView`), which already filters what clients receive |
| Moves between scopes | `canPlaceNote()`, which decides who can place a note where |
| Accepting and rejecting by base version | The protocol of collaborative editing, at the level of keystrokes |
| The live layer | Collaborative editing of text and code notes, already built |
| Context outside a subtree | The same problem. The branch hides inherited attributes that a member can't see. |

## What differs

*   **Trust.** The branch needs a server that reads everything: the filtered Becca, the write checks, attributes only an owner can change, the trust of scripts, admins who see all notes. A blind relay can only check read and write for each scope. Multiple users therefore synchronize through a relay in trusted mode. See <a class="reference-link" href="Replicas%20and%20relays.md">Replicas and relays</a>.
*   **Users and grants must synchronize** for the desktop or mobile app of a member to work offline. In Sync v2, they are registers of a system scope. In blind mode, a grant is a membership on the relay and a wrapped key.
*   **State shared by all users** that Sync v2 separates: whether a branch is expanded, the one key of protected notes, and the blob IDs that reveal that somebody else has the same content.

## Why multiple users don't move to encryption from end to end

Moving the branch to blind mode would cost:

*   Every server feature that reads notes: backend scripts and their schedules, reminders, published notes, custom request handlers, ETAPI, MCP, AI, search, OCR, and the Web Clipper. Each would need a device with keys.
*   The thin browser client: a member in a browser would run the standalone version, download their scopes and keep keys in the browser.
*   Fine write rules, such as "only the owner sets `#shareAlias`". They concern attributes inside notes the user can write, so keys can't separate them. Each device would have to check them when applying a change, and devices with different versions could disagree.
*   Recovery: an admin couldn't read or recover the notes of a member.

What it would gain is a server whose disk and backups reveal nothing, which isn't the main purpose of several users on a self-hosted server. Private subtrees give that protection where a user wants it.

## Before the branch is merged

These are cheap before the merge, and expensive after it:

1.  **One identity for each user across instances.** A `userId` is created with `newEntityId()` on each instance, and the primary admin is created again on every instance, so it has a different ID on each. Homes, hidden notes and launchers build their note IDs from it (`user_homes.ts`). As soon as users synchronize, these note IDs differ between devices. Give the primary admin a fixed ID, or stop deriving note IDs from the user ID.
2.  **Raise `SYNC_VERSION`.** The branch lists this as undecided: instances without the new columns can't read some synchronized rows.
3.  **Fill `entity_changes.userId`** with the author of the change instead of the placeholder.
4.  **Keep visibility a pure function** of the user, the tree and the grants (`note_visibility.ts`), so that a relay in trusted mode can use it to filter synchronization.

## Order

1.  Merge multiple users, with the changes above.
2.  Build the format of changes and the device keys.
3.  Add private subtrees on trusted servers, replacing the shared key of protected notes.
4.  Add synchronization in trusted mode for the devices of members.
5.  Add the blind relay on Cloudflare.