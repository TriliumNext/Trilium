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

## Access to shared notes

### Each granted note is the root of a scope

A grant gives access to a note and everything below it, and never takes any away from a note further down. This is the definition of a scope. The server therefore creates a scope for each note with a grant, and every user with a grant to it subscribes to the same one.

*   **All of them receive the same changes**, so their log hashes and state hashes can be compared, as in any other scope. If the server instead left out some notes for each member, two members would never have the same hashes.
*   **Their devices get the key of this scope only.** The server doesn't have to be trusted to leave out what a key would open.
*   **The right to write belongs to the user**, not to the scope. One member can read a folder while another one edits it.
*   **A user also sees the notes that they own**, and everything below them. Most are in their home, or in a folder that is shared with them. The server adds the others to their personal scope, such as a note that they created in a folder of somebody else, after they lost access to this folder.

The server creates the scope as described under _Moves between scopes_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>. For a private subtree, whose keys it doesn't have, a device of the owner does this.

### A new grant

The notes of a new grant are usually older than the cursor of the recipient, so the stream alone would never bring them:

1.  The server writes the grant, creates the scope if it doesn't exist, and encrypts its key for each device of the recipient.
2.  It tells the connected devices that they can subscribe to a new scope. The others learn this when they connect.
3.  Each device subscribes: it downloads a snapshot of the scope, as a new device does, and sets its cursor for this scope to the sequence number of the snapshot. From then on, it follows the stream.
4.  The notes appear below _Shared with me_.

A note can already be on the device through another scope. Its registers have the same names and heads there, so the device keeps the later value of each. Until the snapshot is complete, the device isn't up to date. See <a class="reference-link" href="Transport.md">Transport</a>.

A user who joins a group gets the scopes of its grants in the same way.

### A revoked grant

1.  The server removes the grant. It no longer sends the scope to the devices of the user, and the scope gets a new key for those who stay. If nobody is left, the scope is removed.
2.  Each device of the user first saves the edits that still wait in its outbox, as described under _Changes that aren't allowed_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>. A device that is offline does this when it connects again.
3.  It then unsubscribes, which deletes the notes that no other scope of the device holds, with their blobs.
4.  It pushes no deletion. The rows are removed from this device only, and not marked as deleted, or the deletion would reach the owner.

A note that is moved into a shared folder, or out of it, reaches or leaves the devices of the members as described under _Moves between scopes_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.

As with a revoked device, this can't take back what a user has copied before.

### The owner of a note

The owner of a note (`notes.ownerId`) is a register of the note. The server accepts it only if it names the user of the device that creates the note, and only admins can change it. A note without an owner belongs to the primary admin.

The list of devices names the user of each device. Together with the owner and the grants, a device knows without the server:

*   **Whose reminders to show.** As in the branch, a reminder goes to the owner of the note (`getNoteRecipientId()`). The device of a member therefore raises none for a note that somebody else shared with them.
*   **Which scripts can run**, as a script runs only if its owner has the rights that it gets.
*   **What the user can change.** The interface shows a note as read-only, and refuses what the server would refuse.

## Changing the users

### From one user to several

Before the first device of a second user is paired, a device of the primary admin or the server:

1.  Creates the hidden note of the admin, and moves the personal content out of the system notes, such as `_llmChat`, `_search` and the launch bar.
2.  Creates the three kinds of scopes, each with a new key, and moves the entities of the system scope to them, as described under _Moves between scopes_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
3.  Removes the system scope.

The system scope can't simply become the common one. The newest key of a scope opens all older ones, so a member would get a key that opens the secrets and chats stored before the split.

### When a user leaves

Only an admin can remove a user, after they confirm it with their login. See _In trusted mode_ in <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>. This revokes all devices of the user, and each scope that these devices held gets a new key, the common one included. An admin who becomes a member keeps their devices, but the admin scope and every other scope that they lose get a new key.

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
4.  **Keep visibility a pure function** of the user, the tree and the grants (`note_visibility.ts`), so that a server in trusted mode can derive from it which scopes each user receives, and compare the scopes with what the user can see.
5.  **Move the personal content of the primary admin** out of the system notes when the second user is created. Today, the admin gets a hidden note, but what is already in `_llmChat` and the others stays there, where it would be in the common scope.
6.  **Separate secrets from options that members read.** `llmProviders` holds the keys of the providers next to the list of models, and the server removes the keys when a member asks for it. A register can't be given in part, so the keys need an option of their own. The same goes for the credentials in `syncServerHost` and `syncProxy`.

## Order

The steps of Sync v2 are in <a class="reference-link" href="Development%20plan.md">Development plan</a>. Multiple users depend on them as follows:

*   **The branch doesn't wait for Sync v2**, and steps 1 to 4 of the plan don't wait for the branch. Until the devices of members can synchronize, synchronization stays off with several users, as today.
*   **The devices of members** come after the branch is merged, with the changes above, and after the release of v2 for documents with one user. They use the server in trusted mode, and need nothing from the relay on Cloudflare.
*   **Private subtrees** on trusted servers, which replace the shared key of protected notes, come after the release.