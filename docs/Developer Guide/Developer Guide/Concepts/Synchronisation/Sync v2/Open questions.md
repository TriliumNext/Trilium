# Open questions
These questions aren't settled yet. Each needs a prototype, a measurement or a decision.

## Format and data

*   **The database format pages while v2 is experimental.** The pages of the _Trilium database format_ must describe every change of the database in the same pull request. Either the experimental `sync2_` tables get a section marked as experimental, or they are documented only at the release.
*   **Values that a device stores twice.** The table of registers holds every accepted value, which the rows of the entities usually hold too. With a part of a real database of 2 GB, half of the table was the contents of small notes. Once the library is connected to the rows, the table could keep a value only if it differs from the row, such as while a local edit waits. The state hash and a snapshot would then read the values from the rows.
*   **Large contents that a server stores twice.** A server that is both a relay and a replica holds each large blob in its database, and again as encrypted chunks for the other devices. With a real database of 2 GB, the chunks took 1.55 GB. Compaction doesn't help, as these chunks are in use. In trusted mode, the server can read the blobs, so it could encrypt a chunk again when a device asks for it. The result must have the same bytes each time, as the chunk is named and checked by what was uploaded first. This should be decided before the relay becomes a part of the server.
*   **The merge of text notes.** A three-way merge of the HTML of CKEditor, or of its model, decides whether "no lost edits" holds in practice for the most common note type.
*   **Old migrations.** Whether the data migrations that exist today must follow the rules for Sync v2, or whether a document converts only when its data has the newest format.
*   **Registers of attributes.** Whether the position of an attribute deserves a register of its own, or is part of its value.

## Tree

*   **Cycles on a partial device.** A device that doesn't hold the whole tree can't fully check a move for cycles through clones outside its scopes. Exact checks need either a relay that sees the structure of the tree, which costs privacy, or a full replica that reviews moves.
*   **The `tree` register across scopes.** One register for the whole document serializes all moves, also those of people who share nothing else.

## Encryption

*   **WebCrypto in the iOS app.** Whether `crypto.subtle` exists at `capacitor://localhost` was only concluded from OPFS, which needs a secure context too, and works there. If it doesn't exist, every algorithm needs a library. This is checked before step 1 of the <a class="reference-link" href="Development%20plan.md">Development plan</a>.
*   **Signatures that only some devices accept.** Implementations of Ed25519 can differ on signatures that were made wrongly on purpose, such as between WebCrypto and a library. A device in bad faith could write a change that the relay accepts and some devices refuse, which stops them. Either all of them follow the same strict rules, or a device treats such a change like a wrong name, as described in <a class="reference-link" href="Checks.md">Checks</a>.
*   **Changes of a revoked device.** An honest relay refuses them. A relay that works together with the thief of a device could still accept one, and the other devices can't tell it from a change that was made before the revocation. The revocation could name the `counter` of the last change that counts, but a change that the revoking device hadn't received yet would then be lost.
*   **Replacing the owner key.** An entry that the old owner key signed before the replacement must stay valid, and one that it signs later must not. As the entries have no order, the new key has to sign the list of those that count.
*   **Device keys on mobile.** Whether the Android Keystore and the iOS Keychain should protect them, instead of IndexedDB alone. This needs a native plugin.
*   **The cost of opening the owner key.** Which function and parameters derive a key from the password, so that guessing is slow, but a phone and the standalone version still have enough memory for it.
*   **The number of scopes with many grants.** Each note with a grant is the root of a scope, and the change keys of a note are encrypted for every scope that holds it. Each scope costs an X25519 exchange when a change is written and when it is opened. How many grants inside each other a server can handle needs a measurement, and so does the time that a phone needs to open a large snapshot.
*   **Shared scopes in the other person's Trilium.** Whether a received scope is a document of its own, or appears inside theirs, and which built-in notes and options it uses.

## Interface

*   **Changes under the user.** A local write that the relay rejects is already shown. After the merge, the note can change while the user looks at it.
*   **Conflicts.** How a conflict kept as a revision is shown, and how the user compares and resolves it.

## Relay

*   **Who forwards notifications with a blind relay.** In v1, it is the instance without a sync server (`isForwardingInstance()`). With a blind relay, every device has one, and the relay can't read the notifications. The user could choose one device, which must then run all the time.
*   **Moving a document** between a self-hosted relay and the Cloudflare relay, and whether a document can have two relays at different times.
*   **A revoked device after a restore.** It can connect to a restored relay until a device that knows of the revocation connects. The relay could accept only the device of the person who restores it until the list of devices was checked, but a host that went back by itself isn't noticed in time.
*   **The largest change.** A large change is uploaded as a file, so that it can still be accepted as a whole. How large it can be needs a measurement on the Cloudflare relay. Above that, a return to a backup or the protection of a large subtree would need several changes, and other devices would see states in between.
*   **The cost of the triggers.** How much they slow down an import of thousands of notes, and whether they behave the same in `better-sqlite3` and in the SQLite of the standalone version.
*   **A relay on a local network** run by a desktop app: discovery, and what happens when it is off.
*   **The live layer** over a blind relay: collaborative editing needs the access of the scope, and its hash comparison stays possible, but the editor that saves must hold the key.

## Setup

*   **Pending blobs of the first upload.** What a device shows for a note whose blob the first device hasn't uploaded yet, and what happens if the first device is lost before it finishes.
*   **Devices left on v1.** How the user learns which devices haven't been converted yet, as v1 has no list of devices, and how long the conversion record is kept for them.
*   **Chains of sync servers.** A v1 sync server can itself synchronize with another one. Change IDs belong to one server, so the devices of the others can't use the record. Without it, every difference on an entity with unsent changes is a conflict.
*   **Reads in the base.** Whether registers other than `existence` need to be read, such as the `type` of a note for a write of its content.