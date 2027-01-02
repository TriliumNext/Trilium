# Scopes and partial sync
A scope is a subtree with its own key. A device holds the scopes it subscribes to and receives nothing of the others. The same mechanism shares a subtree with other people.

## Two kinds of partial sync

*   **Content on demand.** A device receives all entities, but downloads blobs of more than 4 KB only for the subtrees it keeps offline, and the others when they are opened. This needs no scopes: these blobs already travel separately. It saves the most space, as they are most of a document, but the device still knows every title.
*   **Partial replicas.** A device holds only some subtrees, and never receives the rest. This needs scopes.

## Scopes

*   A scope has a root note, and contains everything below it, apart from what the [system scopes](#system-scopes) leave out. A note with several parents can be in several scopes.
*   A branch is in the scopes of its parent, not in those of its note. The root of a scope is therefore in the scope without the branches above it. They would reveal the ID of each parent and the prefixes, which can be text of the user.
*   Every change lists its scopes, and carries its change keys encrypted for each of them. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
*   A document with one scope, `root`, is the common case, and the format is the same.

### System scopes

The hidden subtree, the synced options and the ETAPI tokens belong to no subtree of the user, but the devices need them. How many scopes hold them depends on the document:

| The document has | Where they are |
| --- | --- |
| One scope | In `root`, with everything else |
| Several scopes, and one user | In one **system scope**, to which every device of the user subscribes. It is split from `root` before the first other scope is created. |
| Several users | In a **common scope** for all users, an **admin scope**, and a **personal scope** for each user. They replace the system scope before the first device of a second user is paired. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>. |

None of them is ever given to a person who only receives a shared scope, as they contain secrets such as the keys of AI providers.

### Bookmarks and published notes

Publishing a note clones it below `_share`, a bookmark clones it below `_lbBookmarks`, and a note dropped on the launch bar is cloned among the launchers. All of these are in the hidden subtree. If these clones counted, every such note would be in the system scope, with everything below it, and reach each partial device of the user.

These branches therefore don't extend a scope:

*   Those for which `BBranch.isWeak` is true, which are the bookmarks and the published notes. They already don't count as clones when a note is deleted.
*   Those of a note in the launch bar that isn't a launcher.

For such a note:

*   **The note stays in the scopes of its other parents.** Publishing or bookmarking it changes no scope, and encrypts no key again.
*   **The branch itself is in the system scope**, as it belongs to the launch bar, the bookmarks or the published notes. A device that doesn't hold the note receives only the IDs, the position and the prefix of the branch, and doesn't show it. If the device subscribes to a scope of the note later, the bookmark appears. Other people don't receive the branch.
*   **A note without any other parent**, such as one created directly below `_share`, is in the system scope, with the notes below it. Otherwise, it would be in no scope, and reach no device.

With several users, the branch of a bookmark or of a note in the launch bar is in the personal scope of its user, and that of a published note in the common scope. A note without any other parent is in the personal scope of its owner.

## Membership on the relay

The relay, not the writer, decides which scopes a change reaches.

*   Each register key starts with the handle of its entity, and the relay keeps a table `entityHandle → scopes`. A new entity gets the scopes of its home, the note that it belongs to, and only a device that can write there can create it. See _Register keys_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   The relay sends a change according to its current table. An edit that races with a move therefore can't reach the old scope only.
*   Writers change the table only with explicit scope changes, which go with moves, clones, and deletions that take a note out of a scope. Those take turns on the `tree` register, so whoever recomputes the membership knows all other moves.
*   A scope change also writes the `scopes` register of every note that it moves. Creating a note doesn't write `tree`, so a device can add a note to a subtree while another device moves that subtree to a new scope. The new note reads the `scopes` of its parent, so the relay rejects whichever of the two comes second: the new note then gets the scopes of its parent, or the move includes the new note.

### Keys for every scope

A writer might not hold all scopes of a note, and can have missed that the note was added to another one. The relay therefore checks the keys of a change after its heads, without opening them. This is the last check before it accepts the change:

| The change | What must be there |
| --- | --- |
| Writes a value | Its change key, encrypted for each scope in which the entity is once the change is accepted |
| Adds a note to a scope | For each current value of the entities that it adds, the change key encrypted for this scope, in `addedKeys` |

In both cases, the key must have the current generation of the scope. Keys for other scopes are dropped.

If a key is missing or has an old generation, the relay refuses the change and names the scopes. This isn't a conflict, and the user isn't told. The device first receives the stream, which holds the new `scopes` or the newer values, then encrypts the missing keys and sends the change again, with the same `clientChangeId` and a new `counter`, as the relay can have accepted later changes of the device in the meantime. If the `scopes` register doesn't name a scope that the relay asks for, the device doesn't encrypt anything for it, and tells the user that the relay made an invalid request.

An edit that races with a scope change is safe in both orders. _Groceries_ is in the scope _Home_, and the desktop adds it to the scope _Shared_, while the phone, which holds only _Home_, edits its content:

| Accepted first | Refused | What happens |
| --- | --- | --- |
| The scope change | The edit, as it has no key for _Shared_ | The phone receives the new `scopes`, encrypts the change key with the public half of _Shared_, and sends the edit again. |
| The edit | The scope change, as `addedKeys` has no key for the new content | The desktop receives the edit, adds its key and sends the scope change again. |

*   **The edit doesn't read `scopes`.** The check of the keys already finds the race, and a read would also reject changes that have all keys.
*   **A new entity still reads the `scopes` of its home.** The relay can't know that a scope change lacks a new note, as it doesn't know the tree.
*   **The rule is the same in trusted mode.** The server could add a missing key by itself, but not for a private subtree.

### Notes in several scopes

A device that holds only one scope of a note can't see its branches in the others. If it deletes the only branch that it sees, the note must not be deleted for everybody. The `scopes` register of the note, which the device holds, tells it whether there are others:

*   **The note is also in another scope.** The device deletes the branch, and takes the note out of this scope, with everything below it that has no other place in the scope. The change writes the `scopes` of each of these notes, and `tree`.
*   **The note is in no other scope.** The device sees all of its branches, and the rules of <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a> apply.

Two devices that each take a note out of a different scope both write its `scopes`, so the second one is rejected. If its scope is now the last one, it keeps the branch, and tells the user.

The interface says _Remove from this subtree_ instead of _Delete_ when the note stays elsewhere. Otherwise, a person who receives a shared scope could believe that they deleted the note of the owner.

## Subscribing

*   Subscribing to a scope downloads the latest write of each of its registers.
*   Each device has a cursor for each scope.
*   Unsubscribing deletes on the device the entities that no other subscribed scope holds.

## Sharing with other people

To share a scope with another person, a device encrypts two keys for each of their devices:

*   **The private half of the scope key**, which opens the changes and blobs of this scope, and of no other.
*   **The name key** of the document, which opens nothing, but gives registers the same names for everybody.

Adding their devices, and ending the sharing, needs the password, as for any other device. To end it, the scope gets a new generation of its key, as for a revoked device. The other scopes aren't affected.

The right to write is a permission for each scope, which the relay can enforce without reading anything, as it knows the scopes of each entity. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## Context outside the subtree

A subtree doesn't behave the same alone:

*   Inherited attributes come from the notes above it, such as `#archived`, CSS, or `child:` labels.
*   `~template` relations bring attributes from elsewhere.
*   Relations and links point outside.
*   The hidden subtree and the synced options matter everywhere.

What a device gets to fill these gaps depends on whose device it is. A title or an attribute above the root can be private, such as the name of a folder, or the password in an inheritable `#shareCredentials`.

### On the devices of the user

A device that holds only some scopes also gets a read-only **context** for each of them: the path of notes above its root, with their titles, branches and inheritable attributes, and the templates from other scopes that its notes use.

*   **The context isn't a part of the scope**, as whoever has the key of the scope could open it. It is a register of its own for each scope, in the system scope.
*   **It is a copy.** A device that changes a title, an attribute or the place of a note above the root writes the context in the same change.
*   **With several users, each has a context of their own** in their personal scope. The server writes it, and includes only the notes that this user can see.

### On the devices of other people

A person who receives a shared scope gets no context, in either trust mode. This also applies to a member who can see a note, but not its parents.

*   **The root has no parent there.** Trilium shows it below _Shared with me_, as the multi-user branch does with its virtual note `_sharedWithMe`.
*   **Inherited attributes from above don't apply**, and neither do templates from outside. Nothing tells the person that they exist. In this way, a script or a style that the owner attached further up doesn't run on the devices of the other person either.
*   **The owner decides what comes along.** When they share a subtree, Trilium lists the attributes and templates that stay behind and change how its notes look or work, such as `#readOnly` or a template with promoted attributes. The owner can copy an attribute to the root, or clone a template into the subtree. Both then belong to the scope, like everything else in it.
*   **Built-in templates work**, as each Trilium has them, with the same IDs.

The value of a relation or a link in a shared note still reveals the ID of its target, but not its title. A link to a note that the device doesn't hold is shown as unavailable, not broken.

## Code that expects the whole tree

Becca already creates "skeleton" notes when a branch arrives before its note (see `sync_skeleton_notes.spec.ts`), but only until the note arrives. On a partial replica, they stay.

*   **The consistency checks are the danger.** If they "fix" a missing parent by moving a note to the root, the fix synchronizes to every device, and moves the note there for everybody. They must know the scopes, and never repair an entity that is only outside them. In the same way, they must not delete a branch in the hidden subtree whose note the device doesn't hold.
*   Search, note paths and code that expects `root` need the same care.

## Moves between scopes

*   A device can only move a note between scopes it holds.
*   Moving a large subtree into a scope encrypts the change keys of its current values for the new scope, and adds the entities to the scope on the relay. No content is encrypted or uploaded again, as the keys of its chunks are inside the values. If a change wrote several notes, only the keys of those that move are added. They are in the `addedKeys` of the change. This is one large change, which needs progress in the interface.
*   **The devices of the new scope receive the older values too.** These were written before their cursors, so the relay sends the latest write of each register of the moved notes together with the scope change. A device applies all of them in one transaction. One that is offline receives them when its stream reaches the scope change.
*   **The devices that hold only the old scope remove the notes**, as when they unsubscribe. They don't mark them as deleted, and push nothing. Edits of these notes that still wait are handled as described under _Changes that aren't allowed_ in <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.
*   A device can't see the whole tree, so it checks for cycles only across the notes and the context it holds. See <a class="reference-link" href="Open%20questions.md">Open questions</a>.