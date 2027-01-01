# Open questions
These questions aren't settled yet. Each needs a prototype, a measurement or a decision.

## Format and data

*   **The database format pages while v2 is experimental.** The pages of the _Trilium database format_ must describe every change of the database in the same pull request. Either the experimental `sync2_` tables get a section marked as experimental, or they are documented only at the release.
*   **The merge of text notes.** A three-way merge of the HTML of CKEditor, or of its model, decides whether "no lost edits" holds in practice for the most common note type.
*   **Registers of attributes.** Whether the position of an attribute deserves a register of its own, or is part of its value.

## Tree

*   **Cycles on a partial device.** A device that doesn't hold the whole tree can't fully check a move for cycles through clones outside its scopes. Exact checks need either a relay that sees the structure of the tree, which costs privacy, or a full replica that reviews moves.
*   **The `tree` register across scopes.** One register for the whole document serializes all moves, also those of people who share nothing else.
*   **An edit while its note changes scope.** The relay sends the edit to the new scope, but the edit carries its change key only for the old one, so the devices of the new scope can't decrypt it. Either every change reads the `scopes` of its note, not only one that adds an entity, or a device that holds both scopes adds the missing key.

## Encryption

*   **WebCrypto support** for Ed25519 and X25519 in the WebViews of Android and iOS, and which library covers a gap without weighing on the standalone bundle.
*   **Recovery.** Whether a recovery key is offered when a document is created, and where it is kept.
*   **Rotation after a revocation** in a document with many scopes, and its cost on the relay.

## Interface

*   **Changes under the user.** A local write that the relay rejects is already shown. After the merge, the note can change while the user looks at it.
*   **Conflicts.** How a conflict kept as a revision is shown, and how the user compares and resolves it.

## Relay

*   **Moving a document** between a self-hosted relay and the Cloudflare relay, and whether a document can have two relays at different times.
*   **A relay on a local network** run by a desktop app: discovery, and what happens when it is off.
*   **The live layer** over a blind relay: collaborative editing needs the access of the scope, and its hash comparison stays possible, but the editor that saves must hold the key.

## Setup

*   **Pending blobs of the first upload.** What a device shows for a note whose blob the first device hasn't uploaded yet, and what happens if the first device is lost before it finishes.
*   **Converting a v1 document** while a device is offline: how long the v1 sync server keeps serving the devices that haven't paired yet, and how the user learns which devices are left.
*   **Reads in the base.** Whether registers other than `existence` need to be read, such as the `type` of a note for a write of its content, and whether a new relation reads the `existence` of its target. Without that read, a relation can be accepted after its target was deleted.