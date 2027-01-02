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
| Context outside a subtree | The same problem. Neither shows a member the notes above a shared one, or the attributes inherited from them. |

## What differs

*   **Trust.** The branch needs a server that reads everything: the filtered Becca, the write checks, attributes only an owner can change, the trust of scripts, admins who see all notes. A blind relay can only check read and write for each scope. Multiple users therefore synchronize through a relay in trusted mode. See <a class="reference-link" href="Replicas%20and%20relays.md">Replicas and relays</a>.
*   **Users and grants must synchronize** for the desktop or mobile app of a member to work offline. In Sync v2, they are registers, in the scopes described [below](#the-system-scopes). In blind mode, a grant is a membership on the relay and a wrapped key.
*   **Hidden attributes still have an effect on the server.** The branch applies what a note inherits from notes that a member can't see, but doesn't show it. The device of the member doesn't receive these attributes, so it can't apply them. The same note can therefore behave differently in the browser and in the desktop app of a member. See _Context outside the subtree_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
*   **State shared by all users** that Sync v2 separates: whether a branch is expanded, the one key of protected notes, and the blob IDs that reveal that somebody else has the same content.

## The system scopes

With one user, a single system scope holds the hidden subtree, the synced options and the ETAPI tokens. The device of a member needs some of them, such as the templates, but must not receive the keys of AI providers or the chats of somebody else. With several users, three kinds of scopes therefore replace it:

| Scope | Who reads it | Who writes it | What it holds |
| --- | --- | --- | --- |
| Common | Every user | The server and admins | The built-in notes that all users share, such as the templates and the states of tasks. The names and roles of the users, and the groups with their members. The options of the server without secrets, such as `locale`. |
| Admin | Admins | The server and admins | The notes of the tools for admins, such as `_sqlConsole`. The options with secrets. The email addresses and password hashes of the users. |
| Personal, one for each user | The user | The user and the server | The hidden note of the user, `hidden_<userId>`, with their launch bar, bookmarks, AI chats and search history. Their preferences, ETAPI tokens and notifications. |

*   **A hidden note isn't in the common scope**, although it is below `_hidden`. The common scope ends at `_users`, the note that holds the hidden notes. That note itself and its branches are in the admin scope. The path above a hidden note is part of the context that the personal scope carries.
*   **The home of a user is an ordinary scope**, not a part of the personal one. A phone can then hold the launch bar without all notes of the user. The home stays in `root` too, which the admins hold.
*   **A preference has one register for each user.** As in `user_options`, a preference that the user never changed has the value of the option of the instance. Such an option is therefore in the common scope.
*   **A grant to a user** is in the admin scope, and in the personal scopes of its recipient and of the owner of the note. Their devices then know what they can read and write, and no other member learns with whom a note is shared. **A grant to a group** is in the common scope, as the members of a group change. The other users can see the ID of the note, but not its title.
*   **The server checks each write** by the rules of the branch, as always in trusted mode. A member can therefore publish their own note, although its branch below `_share` is in the common scope.
*   **Notes that users create below `_share` or `_userHidden`** are in the personal scope of their owner. These two containers are open to every user (`isOpenContainer()`), but the notes in them aren't.

### From one user to several

Before the first device of a second user is paired, a device of the primary admin or the server:

1.  Creates the hidden note of the admin, and moves the personal content out of the system notes, such as `_llmChat`, `_search` and the launch bar.
2.  Creates the three kinds of scopes, each with a new key, and moves the entities of the system scope to them, as described under _Moves between scopes_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
3.  Removes the system scope.

The system scope can't simply become the common one. The newest key of a scope opens all older ones, so a member would get a key that opens the secrets and chats stored before the split.

### When a user leaves

Removing a user revokes all of their devices, and each scope that these devices held gets a new key, the common one included. An admin who becomes a member keeps their devices, but the admin scope and every other scope that they lose get a new key.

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
5.  **Move the personal content of the primary admin** out of the system notes when the second user is created. Today, the admin gets a hidden note, but what is already in `_llmChat` and the others stays there, where it would be in the common scope.
6.  **Separate secrets from options that members read.** `llmProviders` holds the keys of the providers next to the list of models, and the server removes the keys when a member asks for it. A register can't be given in part, so the keys need an option of their own. The same goes for the credentials in `syncServerHost` and `syncProxy`.

## Order

1.  Merge multiple users, with the changes above.
2.  Build the format of changes and the device keys.
3.  Add private subtrees on trusted servers, replacing the shared key of protected notes.
4.  Add synchronization in trusted mode for the devices of members.
5.  Add the blind relay on Cloudflare.