# Scopes and partial sync
A scope is a subtree with its own key. A device holds the scopes it subscribes to and receives nothing of the others. The same mechanism shares a subtree with other people.

## Two kinds of partial sync

*   **Content on demand.** A device receives all entities, but downloads blobs only for the subtrees it keeps offline, and the others when they are opened. This needs no scopes: blobs already travel separately. It saves the most space, as blobs are most of a document, but the device still knows every title.
*   **Partial replicas.** A device holds only some subtrees, and never receives the rest. This needs scopes.

## Scopes

*   A scope has a root note, and contains everything below it, apart from what the [system scopes](#system-scopes) leave out. A note with several parents can be in several scopes.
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

*   Each change carries the handles of its entities, `HMAC(nameKey, entityId)`, and the relay keeps a table `entityHandle → scopes`.
*   The relay sends a change according to its current table. An edit that races with a move therefore can't reach the old scope only.
*   Writers change the table only with explicit scope changes, which go with moves and clones. Those take turns on the `tree` register, so whoever recomputes the membership knows all other moves.
*   A scope change also writes the `scopes` register of every note that it moves. Creating a note doesn't write `tree`, so a device can add a note to a subtree while another device moves that subtree to a new scope. The new note reads the `scopes` of its parent, so the relay rejects whichever of the two comes second: the new note then gets the scopes of its parent, or the move includes the new note.

## Subscribing

*   Subscribing to a scope downloads the latest write of each of its registers.
*   Each device has a cursor for each scope.
*   Unsubscribing deletes on the device the entities that no other subscribed scope holds.

## Sharing with other people

To share a scope with another person, a device encrypts two keys for each of their devices:

*   **The scope key**, which opens the changes and blobs of this scope, and of no other.
*   **The name key** of the document, which opens nothing, but gives registers the same names for everybody.

To end the sharing, the scope gets a new generation of its key, as for a revoked device. The other scopes aren't affected.

The right to write is a permission for each scope, which the relay can enforce without reading anything, as it knows the scopes of each entity. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## Context outside the subtree

A subtree doesn't behave the same alone:

*   Inherited attributes come from the notes above it, such as `#archived`, CSS, or `child:` labels.
*   `~template` relations bring attributes from elsewhere.
*   Relations and links point outside.
*   The hidden subtree and the synced options matter everywhere.

A scope therefore carries read-only context: the path of notes above its root, with their titles and inheritable attributes only, and the templates it uses. For the devices of the users of the document, the system scopes hold the rest. Another person gets only the context that the scope itself carries. A link to a note that no subscribed scope holds is shown as unavailable, not broken.

## Code that expects the whole tree

Becca already creates "skeleton" notes when a branch arrives before its note (see `sync_skeleton_notes.spec.ts`), but only until the note arrives. On a partial replica, they stay.

*   **The consistency checks are the danger.** If they "fix" a missing parent by moving a note to the root, the fix synchronizes to every device, and moves the note there for everybody. They must know the scopes, and never repair an entity that is only outside them. In the same way, they must not delete a branch in the hidden subtree whose note the device doesn't hold.
*   Search, note paths and code that expects `root` need the same care.

## Moves between scopes

*   A device can only move a note between scopes it holds.
*   Moving a large subtree into a scope encrypts the change keys of its current values for the new scope, and adds the entities to the scope on the relay. No content is encrypted or uploaded again, as the keys of its chunks are inside the values. If a change wrote several notes, only the keys of those that move are added. This is one large change, which needs progress in the interface.
*   A device can't see the whole tree, so it checks for cycles only across the notes and the context it holds. See <a class="reference-link" href="Open%20questions.md">Open questions</a>.