# Scopes and partial sync
A scope is a subtree with its own key. A device holds the scopes it subscribes to and receives nothing of the others. The same mechanism shares a subtree with other people.

## Two kinds of partial sync

*   **Content on demand.** A device receives all entities, but downloads blobs only for the subtrees it keeps offline, and the others when they are opened. This needs no scopes: blobs already travel separately. It saves the most space, as blobs are most of a document, but the device still knows every title.
*   **Partial replicas.** A device holds only some subtrees, and never receives the rest. This needs scopes.

## Scopes

*   A scope has a root note, and contains everything below it. A note with several parents can be in several scopes.
*   Every change lists its scopes, and carries its change keys encrypted for each of them. See <a class="reference-link" href="Encryption%20and%20devices.md">Encryption and devices</a>.
*   A system scope, to which every device of the owner subscribes, holds the hidden subtree, the synced options and the ETAPI tokens. It has a key of its own, and is never shared with other people, as it contains secrets such as the keys of AI providers.
*   A document with one scope is the common case, and the format is the same. This scope, `root`, then also holds what belongs to the system scope. The system scope is split from it before the first other scope is created.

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

To share a scope with another person, a device encrypts three keys for each of their devices:

*   **The scope key**, which opens the changes and blobs of this scope, and of no other.
*   **The blob name key** of the scope.
*   **The name key** of the document, which opens nothing, but gives registers the same names for everybody.

To end the sharing, the scope gets a new generation of its key, as for a revoked device. The other scopes aren't affected.

The right to write is a permission for each scope, which the relay can enforce without reading anything, as it knows the scopes of each entity. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

## Context outside the subtree

A subtree doesn't behave the same alone:

*   Inherited attributes come from the notes above it, such as `#archived`, CSS, or `child:` labels.
*   `~template` relations bring attributes from elsewhere.
*   Relations and links point outside.
*   The hidden subtree and the synced options matter everywhere.

A scope therefore carries read-only context: the path of notes above its root, with their titles and inheritable attributes only, and the templates it uses. For the devices of the owner, the system scope holds the rest. Another person gets only the context that the scope itself carries. A link to a note that no subscribed scope holds is shown as unavailable, not broken.

## Code that expects the whole tree

Becca already creates "skeleton" notes when a branch arrives before its note (see `sync_skeleton_notes.spec.ts`), but only until the note arrives. On a partial replica, they stay.

*   **The consistency checks are the danger.** If they "fix" a missing parent by moving a note to the root, the fix synchronizes to every device, and moves the note there for everybody. They must know the scopes, and never repair an entity that is only outside them.
*   Search, note paths and code that expects `root` need the same care.

## Moves between scopes

*   A device can only move a note between scopes it holds.
*   Moving a large subtree into a scope encrypts the change keys and the blob keys of its current values for the new scope, and adds the entities to the scope on the relay. No content is encrypted or uploaded again. If a change wrote several notes, only the keys of those that move are added. This is one large change, which needs progress in the interface.
*   A device can't see the whole tree, so it checks for cycles only across the notes and the context it holds. See <a class="reference-link" href="Open%20questions.md">Open questions</a>.