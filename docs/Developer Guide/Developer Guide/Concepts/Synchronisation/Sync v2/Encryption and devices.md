# Encryption and devices
In Sync v2, devices encrypt every change and blob before it leaves them, and identify themselves with a key of their own instead of the shared `documentSecret`.

## Keys

| Key | One for each | Changes | Purpose |
| --- | --- | --- | --- |
| Name key | Document | Never | Names registers and entities for the relay |
| Scope key | Scope | With each revocation | An encryption pair (X25519). The public half encrypts change keys for the scope, and the private half opens them. |
| Change key | Note or branch that a change writes | Never, as each change has new ones | Encrypts the values of the change |
| Chunk key | Chunk | Never | Encrypts one chunk of a blob |
| Owner key | Document | With each new password | A signing pair (Ed25519) that approves changes to the list of devices and new scope keys. Its private half is stored only encrypted. |
| Recovery key | Document | When the user replaces it | Opens the owner key without the password, and receives every scope key. It isn't stored on any device. |
| Device keys | Device | Never | A signing pair (Ed25519) for changes and the challenge of the relay, and an encryption pair (X25519) to receive keys |

There is no key for the whole document that opens everything. A key either names things or encrypts them, never both:

*   **Names must stay the same.** The relay compares them with those it stored years ago. If a revocation changed them, every head, every handle and every base in an outbox would become invalid.
*   **Keys that encrypt must be replaceable**, or a revoked device could read everything written later.
*   **Names must be shared more widely.** Somebody who receives one scope needs the same names as everybody else, but must not be able to open the other scopes.

The content of protected notes keeps its own encryption with the password inside this one, until private subtrees replace it.

### The name key

A note can be in several scopes, but the relay keeps only one head for each register. The name of a register must therefore be the same in all scopes, so the name key belongs to the document, and everybody who holds any of its scopes has it.

It opens nothing. Somebody who has it can only compute the name of an entity whose ID they already know. Note IDs are random, but those of built-in notes and options are not. A person who received one scope, or a revoked device, could therefore find out together with the relay when an option was changed, but not its value.

It never names anything by its content. Otherwise, a person who received one scope could find out together with the relay whether another scope contains a known file. The chunks of blobs therefore have random IDs. See [Blobs](#blobs).

### Envelope encryption

A change is encrypted once, and its keys are encrypted for each scope:

1.  Each note that the change writes gets a change key. It encrypts all values of the note, its attributes and its attachments, which are always in the same scopes.
2.  Each branch that the change writes gets a change key of its own. A branch is in the scopes of its parent, and a note can have parents in different scopes. With a single key, somebody who received the note could also open its branches in other scopes. See <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
3.  Each change key is encrypted with the public half of the current key of each scope that holds the note or the branch, as in HPKE (RFC 9180). The devices of a scope open it with the private half.

Moving a note to another scope therefore encrypts small keys again, not the content.

One key for the whole change would be simpler, but a change can write notes of different scopes. Somebody who holds one of the scopes could then open the values of the others, and only the relay, which doesn't send them, would prevent it.

The signature of the change doesn't cover the encrypted change keys, as a later move adds one for the new scope. It covers a hash of each change key instead. Anybody can encrypt something with the public half of a scope key, also the relay, but a key that was replaced doesn't match the hash. The hash also prevents a writer from giving two scopes different keys that open the same segment to different values.

#### How a change key is encrypted

HPKE is used in its base mode, with X25519, HKDF-SHA256 and AES-256-GCM:

*   **One exchange for each scope of a change.** The writer creates one temporary key pair for it, and encrypts all change keys for this scope with the result. The index of a change key in the change is its sequence number in HPKE, so a relay can't swap two of them.
*   **The `info` of HPKE** holds the scope, the generation, the `deviceId` and the `clientChangeId`. An encrypted key that is copied to another change or scope doesn't open.
*   **Each encrypted key holds the temporary public key**, although the keys for the same scope repeat it. A later move adds keys from another exchange, and each key can then be stored and sent by itself.

#### Why the scope key is a pair

A note can be in the scopes _A_ and _B_, and a device that holds only _A_ can edit it. The devices that hold only _B_ must be able to read this edit. With one secret key for each scope, the writer would need the key of _B_, which also opens everything else in _B_. With a pair, it needs only the public half.

*   **The public halves are signed.** Each generation of a scope key is an entry with the scope, the number of the generation and the public half, signed with the [owner key](#the-owner-key). The relay can't replace it with a key of its own. It gives a device the entries of every scope that holds a note that the device can write.
*   **The device takes the scopes from the `scopes` register** of the note, which another device wrote and signed, never from an answer of the relay. Otherwise, a relay could claim that a note is in a scope of somebody with whom it works together, and the device would encrypt the note for them.
*   **A relay can still hide a new generation**, as it can withhold any change. A writer that was offline during a revocation would then encrypt for the old generation, which the revoked device can open if the relay gives it the change. This is also true for a scope that the writer holds.
*   **The relay checks that no key is missing**, as described under _Keys for every scope_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.
*   **It costs more than one secret key**: a device computes one X25519 exchange for each scope of a change, when it writes the change and when it opens it. All change keys of the change for the same scope share this exchange.

### Segments

Each write of a change is a segment of its own, encrypted with the change key and a random nonce of 12 bytes, with AES-256-GCM. There is no choice of algorithms, as WebCrypto has AES-GCM on every target, and each further one would have to be supported forever. A short random nonce is safe here, because a change key encrypts only the values of one note in one change.

*   **The associated data** of a segment holds its register key, the `deviceId` and the `clientChangeId`. A relay that copies a segment to another register, such as a title to another note, makes its decryption fail.
*   **The name of the register is encrypted with the value.** The device computes the register key from it and compares the two, so the two can't differ.
*   **Values are compressed** if that makes them smaller with their padding. See [Compression](#compression).
*   **Values are padded** with zeros before encryption, so that the size of a segment doesn't reveal the length of a title. The sizes are the powers of two from 128 bytes to 4 KB, and above that those of [blobs](#padding). The size includes the name of the register and the other fields next to the value.
*   **The nonce is random**, so the same title written twice gives different ciphertext, and the relay can't tell that two notes have the same title.
*   **The signature** covers the metadata of the change and the hash of each segment, so a segment that compaction dropped doesn't stop the rest from being verified.

### One purpose for each result

The signing key of a device signs changes, and also the challenge of the relay. Without a difference between the two, a relay could send the metadata of a change as a challenge, and would get a valid signature for it. Each signature, `info`, associated data and hash of a change key therefore starts with a text that names its purpose, such as `trilium-sync2/change`. The exact texts are in <a class="reference-link" href="Wire%20format.md">Wire format</a>.

### Protected notes

The title and the content of a protected note are encrypted with the key of protected notes, as today, and that ciphertext is the value of the segment. A protected title is therefore encrypted twice.

The blob of a protected note or attachment is encrypted twice in the same way: its bytes are the ciphertext that `saveContent()` stores today, and Sync v2 encrypts them again with the chunk key before the upload, or with the value of `content` if it is small. A device without the protected session stores and forwards them without reading them, as in v1. The outer layer is authenticated, so a relay can't alter them, although the inner layer, AES-128-CBC with a digest of 4 bytes, doesn't authenticate them.

### Blobs

A blob that takes up to 4 KB when it is compressed is part of the value of its `content` register, and is compressed, padded and encrypted with it like a title. See _Small blobs_ in <a class="reference-link" href="Transport.md">Transport</a>.

The relay stores a larger blob as one or more **chunks**. Each chunk has a random ID, and is encrypted with a chunk key of its own. A blob of up to 4 MB has a single chunk. The ID of the chunk is part of the associated data, so a relay that returns another chunk makes the decryption fail. The nonce is made from the chunk key and the bytes to encrypt, with an HMAC, and is stored in front of the chunk. A device checks the hash of the chunk before it encrypts it, also when it repeats an upload.

For such a blob, the value of `content` tells a device which chunks to download, and how to open them:

```
{
    blobId: the local blob ID,
    size: the size of the blob without its padding,
    chunks: [ { chunkId, chunkKey, hash }, … ]
}
```

This value is encrypted in its segment, like a title. Outside the encryption, the segment only lists the IDs of its chunks, so that the relay knows which chunks are still needed. A device that opens the value compares the two, as the relay would otherwise delete a chunk that is still needed.

The `hash` is the SHA-256 of the chunk with its padding, before its compression and its encryption.

*   **Nothing about a blob depends on a scope.** Who can open the `content` register can open the chunk. If a note moves to another scope, or a scope gets a new generation of its key, neither the chunks nor their IDs change.
*   **The relay can't recognize a known file by its ID**, as the ID isn't made from the content. The local blob ID, which is a hash of the content, never leaves the encryption.
*   **A large content is uploaded once.** A device keeps the value of each blob it knows. If a revision or a copy of a note has the same blob, its `content` names the same chunks. The relay then sees that the two share a chunk.
*   **Two devices can upload the same content at the same time.** It is then stored twice, which wastes some space but is otherwise harmless. Two values with the same `blobId` count as equal, whatever chunks they name.

An ID made from the content with a key, such as an HMAC, would also avoid the second copy. However, a key for the whole document lets a person who holds one scope test the others for a known file. A key for each scope gives a blob one ID in each scope, and a change couldn't sign them, as a later move adds one.

#### Padding

Encryption doesn't hide the size of a blob. An exact size is enough to recognize many known files, and shows how much a note grew or shrank at each save. A device therefore adds zeros to the end of a blob before it encrypts it, and cuts them off after a download, at the `size` in the value of `content`:

| Size of the blob | Padded to | Extra space |
| --- | --- | --- |
| Inside the value of `content` | Padded with the value: up to 4 KB, to a power of two from 128 bytes | Up to the size of the value |
| From 4 KB to 64 KB | The next multiple of a step that grows with the size, such as 512 bytes for 10 KB | At most 6.3% |
| From 64 KB | The same, such as 64 KB for 3 MB, up to a step of 4 MB | At most 3.2% |

For a compressed blob, this is the size after the compression.

A JPEG image of 3,481,223 bytes, for example, is stored with 3,538,944 bytes, like every other blob in the same range of 64 KB.

The steps are those of Padmé, a padding scheme that Etebase also uses. For a blob of `L` bytes, with `E = floor(log2(L))` and `S = floor(log2(E)) + 1`, the step is `2^(E - S)` bytes. Sync v2 limits it to 4 MB, so that padding never adds more than one chunk.

*   **The whole blob is padded, not each chunk.** Otherwise, a small last chunk would reveal the size of a large file almost exactly.
*   **Padding is part of the format from the start.** If it came later, the blobs that are already stored would have to be uploaded again.
*   **The size of a short note is hidden less.** The relay sees to which power of two its value was padded. Padding all small blobs to 4 KB would hide this too, but would make them several times larger for every device.
*   **It doesn't hide everything.** Few very large files have a similar size, and several files uploaded together can still form a pattern.

#### Compression

Encrypted bytes can't be compressed, neither by the relay nor by HTTP, so the device does it before the encryption, with DEFLATE. In a real database, this makes the encrypted data about 13% smaller. Most of the space is taken by images, PDFs and other files that are already compressed, while small notes take about half.

*   **A value is compressed as a whole**, and not only the blob in it. A protected or binary blob, which is in hexadecimal, therefore takes little more than its own size.
*   **A chunk is compressed only if it gets at least 10% smaller.** The device tries the first 64 KB before the rest, as most large files gain nothing.
*   **The chunks of a blob of more than 4 MB aren't compressed.** Each would have a size of its own, and together they form a pattern by which the relay could recognize a known file.
*   **Two devices can compress the same bytes in another way**, for example the desktop app with zlib and a browser with a JavaScript library. Nothing in the value of `content` depends on the result, so any device that holds the blob can upload a missing chunk again. The same key then encrypts other bytes, which would reveal both with the same nonce. This is why the nonce depends on the bytes.
*   **Each value and each blob is compressed by itself.** If two were compressed together, the size would show what they have in common, and somebody who can write one of them could guess the other.
*   **The size shows how well a text compresses**, and no longer how long it is. The padding hides most of this, as it does for the length.
*   **A reader limits the result to 4 MB**, so a small change can't fill the memory of the other devices.

#### Large blobs

A blob of more than 4 MB is split into chunks of 4 MB, after the padding. An interrupted upload continues with the next chunk. In a new version of the blob, a chunk with the same hash as in the old one is used again, so adding to the end of a large file uploads only the end. This can happen, for example, when a PDF with new annotations is saved.

Chunks that start at boundaries chosen by the content would also be found again after an insertion in the middle. However, their sizes form a pattern by which the relay could recognize a known file. Images, videos and compressed documents wouldn't gain anything from them either.

The chunks of a protected blob are never used again, as its ciphertext differs at each save.

## The owner key

A device that is stolen while it is unlocked holds all the keys that it needs to synchronize. If these were enough to revoke other devices, the thief could lock the owner out. Three actions therefore need the **owner key**, a signing key that no device can use by itself:

*   Adding a device to the list of devices, or revoking one.
*   Creating a new generation of a scope key. The signature covers the devices that receive it, so a thief can't leave out those of the owner.
*   Replacing the owner key or the recovery key.

The relay and every device verify the signature with the public half, and ignore an entry without it. A device doesn't need the owner key to revoke itself.

### Opening it

The list of devices holds the private half twice: once encrypted with a key derived from the password, and once for the recovery key. Each device has a copy of both. To approve an action, the user types the password on any device. The device opens the owner key, signs, and forgets it at once.

*   **Nobody has to check the password.** With a wrong one, the owner key doesn't open. A blind relay never sees the password, only the signature.
*   **It is the password of Trilium**, which also opens protected notes. Synchronization needs one, so a user without a password sets it before the first device is paired.
*   **It isn't the key of protected notes.** That key stays in memory during a protected session, in which the device can be stolen. `resetPassword()` also removes it without asking for the old password.
*   **Guessing is slow, but not limited.** A thief has the encrypted copy, and can try passwords without the relay. The derivation therefore uses its own salt, and stronger parameters than the `N: 16384` of protected notes, as it runs rarely. They are stored next to the copy, so they can be raised later. A weak password still gives little protection, and Trilium says so when it is set.

### Changing the password

Changing the password creates a new owner key, signed by the old one, in the same change as the options of the password. Otherwise, somebody who knows the old password and has an old copy could still use the key. The public half of the recovery key is enough to encrypt the new owner key for it, so the user doesn't have to enter it.

Resetting a forgotten password asks for the recovery key. Without it, the new password opens new protected notes, but not the owner key.

### The recovery key

Trilium creates a recovery key with the document, and offers to save it as words or as a QR code. The user can skip this after a warning, and create another one later with the password. It opens the owner key if the password is forgotten, and the document if [every device is lost](#lost-keys).

### If both are lost

The notes are still on the devices, so the user creates a new document from one of them, and pairs the others with it. This also works for devices that a thief has revoked, and leaves the thief behind. See _A relay without a backup_ in <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

### What it doesn't prevent

Until it is revoked, a stolen device can read, edit, delete and erase what it can write, like any other. Only a backup helps against this.

### In trusted mode

The server holds the owner key, and signs for a user who confirms the action in its web interface with the password, and with the second factor if there is one. Here, the server limits the guesses, and also supports users who sign in without a password. A paired device can ask for an action, but not approve it. The server also signs the new scope keys that are needed when a grant is revoked, after it has checked the rights of the user.

With several users, a user can add and revoke only their own devices, and an admin those of everybody. The keys of private subtrees are the exception: the server doesn't have them, so a device of the owner creates their new generation, and the server approves it.

## Pairing a device

The new device needs the keys of the document, and the other devices need its public keys. Both pass through the relay, which must not be able to read the first or replace the second.

1.  The existing device creates a random secret for an invitation, and registers only an ID on the relay, which is derived from the secret. An invitation expires after five minutes, and only one device can use it.
2.  It shows a QR code with the address of the document on the relay, the secret and its own public signing key.
3.  The new device creates its key pairs and a random device ID. It connects to the relay, names the invitation, and sends its public keys, its ID, its name and its platform to the existing device.
4.  The existing device refuses an ID that is already in the list. It then sends a random number, signed with its key together with the ID and the public keys that it received. The new device verifies that they are its own.
5.  The new device shows a **confirmation code** of six digits, computed from the secret, the public keys of both devices and the random number.
6.  The existing device shows the name and the platform of the device that wants to join. The user types the confirmation code and the password there. If the code matches the keys that it received, the password opens the [owner key](#the-owner-key).
7.  It adds the public keys to the list of devices, in an entry signed with the owner key, and encrypts the name key, the keys of the scopes and the public half of the owner key for the new device. It also sends its log hash, its state hash and the last counter of each device, signed, so that the relay can't give the new device an old snapshot, or send it an old change as a new one. See <a class="reference-link" href="Checks.md">Checks</a>.
8.  The new device opens the keys, and verifies that they are signed by the device that showed the QR code, and that its entry holds its own keys. It stores them, and tells the existing device that it is done.

The existing device must stay open and connected until the pairing ends. If the confirmation code is wrong, or the user cancels, the invitation ends and nothing was added.

If the connection is lost between the last two steps, the new device is in the list, but might not have its keys. The existing device tells the user, who can revoke it and start again.

### What the relay does

The relay connects the two devices, and forwards their messages without reading them:

*   **All messages are encrypted** with two keys derived from the secret, one for each direction. The relay can't read or replace them, so it also doesn't learn the name of the device. AES-GCM authenticates them, so no separate HMAC is needed.
*   **The secret isn't enough to read the keys of the document.** Somebody who photographed the QR code knows it too. These keys are therefore encrypted once more, for the key that the user confirmed with the code.
*   **An invitation belongs to the connection of the device that made it**, and ends with it. The relay keeps it only in memory and needs no timer, as the existing device ends it after five minutes.
*   **The new device can do nothing else on this connection.** It signs in over a new one, and brings its entry with it.

### The confirmation code

The encryption with the secret only proves that the new device knows it. Somebody who photographs the QR code knows it too, and can register their own keys before the device of the user does. The confirmation code shows which device was registered:

*   **The device of the user then has no code to show.** The invitation is already used, and it says so. The user cancels the pairing on the existing device, and starts again.
*   **The user types the code, and doesn't only confirm it.** A question such as _Add this device?_ is easily answered with yes, as the user is adding a device at that moment. The name doesn't help either, as the other device chooses it.
*   **The random number comes after the keys.** A relay that works together with the photographer could otherwise try keys until their code is the same as that of the user's device. In this way, it has one chance in a million. For the same reason, the existing device answers only one request for each invitation.
*   **The signed number names the keys.** If a relay and a photographer replaced the keys on the way, the new device notices before it shows a code.

### Pairing without a camera

Instead of the QR code, the existing device can show a short **pairing code**, which the user types on the new device together with the address of the relay. The first digits name the invitation. From the other six, the two devices agree on the secret over the relay with PAKE, and the existing device then sends the ID of the document and its public signing key, authenticated with the secret. The pairing continues with step 3, with a confirmation code as above.

With PAKE, nobody can find the code by trying all of them on recorded messages. Each guess needs an answer from the existing device, so this device limits them: **it answers one attempt for each invitation**. After a wrong code, the invitation ends, and the user starts again with a new one. The relay ends the invitation too, but the limit can't depend on it, as it could try codes itself.

A guess is therefore right once in a million, and even then, the device still needs the confirmation code. Somebody who finds an open invitation can use up its attempt, but this only ends the invitation.

### The list of devices

The relay stores the list to check signatures, but the devices don't take it from the relay. Each entry is signed with the owner key, and names the device that added it. Otherwise, the relay could add a device of its own, and the next new scope key would be encrypted for it. An entry with a new owner key is signed by the previous one, back to the first entry of the document.

The entries are a set without an order. An entry either adds a device with its two public keys, or revokes one:

*   **Two copies can always be merged.** Each side keeps every valid entry that it receives. A relay that was restored from a backup gets the entries that it lost from the next device that connects, without the password of the user.
*   **A revocation is final**, whatever arrives first. A device that returns gets a new ID.
*   **The keys of a device never change.** An entry that gives a known ID other keys is refused.
*   **The entry of a revoked device stays**, as the devices need its key to verify its earlier changes.

A list with an order, in which each entry names the previous one, would show that an entry is missing. But after a restore, the relay and the devices could have continued it differently, and only the user could decide with the password which entries count.

A device that was restored from a backup or copied is the one exception: it signs its new entry with its old device key, without the password. Such an entry gives no rights that the old one didn't have. When the user revokes one of the two, Trilium shows the other one, and asks whether to revoke it too, as a thief could have made the copy. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

Trilium notifies the user on all devices when a device was added or revoked, or when the owner key or the recovery key was replaced. The notification names the device on which this was done.

## Signing in to the relay

The relay sends a challenge, and the device signs it with its key. The relay knows which scopes each device can read and write.

1.  The relay sends 32 random bytes as its first message, different ones for each connection.
2.  The device signs them together with its ID, and sends the signature with its own entry of the list of devices. A relay that doesn't know the entry yet, because it was restored or the device is new, verifies and adds it.
3.  The relay verifies the signature with the key in the entry. If the device isn't in the list or the signature is wrong, it closes the connection, with the same answer for both.
4.  It sends the list of devices, before any change, as the device needs the keys in it to verify the changes of the others. The device sends back the entries that the relay lacks.

The device doesn't wait for an answer: it asks for the stream right after its signature, so signing in costs one round trip.

*   **A name alone has no effect.** The relay closes an older connection of the same device only after the signature was verified. Otherwise, anybody who knows the ID of a device could keep it offline.
*   **Nothing else is accepted before the signature.** The host closes a connection that doesn't sign in within some seconds.
*   **The relay doesn't sign in to the device.** TLS protects the address. A false relay could withhold changes, but it can't read, forge or move them, like [any relay in bad faith](#a-relay-in-bad-faith).
*   **A false relay can pass the challenge of the real one on** to a device that connects to it, and use the answer. It then receives the encrypted changes, but can't push any, as it can't sign them. The signature doesn't name the address of the relay to prevent this, as a server behind a reverse proxy often doesn't know its own.

## Revoking a device

1.  The user chooses the device on any other one, and types the password. This opens the [owner key](#the-owner-key), which signs the revocation in the list of devices. The relay then refuses the connections of the revoked device.
2.  It creates a new **generation** of the key of each scope that the revoked device held, which is a new pair.
3.  It encrypts the private half of each new key for the encryption key of every remaining device and for the recovery key, and signs the result, with the public half, with the owner key.
4.  It also encrypts the previous private half with the new key. A device that has the newest key can therefore open all older ones, and a new device needs only the newest.
5.  From then on, the relay accepts only changes whose keys are encrypted with the new generation. This also applies to a writer that doesn't hold the scope, and gets the new public half.

What stays as it is:

*   **The names.** Register keys, handles, chunk IDs, heads and the bases in every outbox stay valid.
*   **The stored data.** Old changes and blobs aren't encrypted again. The revoked device was allowed to read them, and can have copies of them.
*   **Changes that wait in an outbox.** A device encrypts the change keys when it sends a change. If a change arrives with an old generation, the relay rejects it for this reason. The device gets the new key, encrypts the change keys again, and sends the change again. This isn't a conflict.

A device that was offline finds its copy of the new key on the relay when it returns.

### Two devices revoke at the same time

A new generation names the one that it replaces and the last entry of the list of devices that its author knew. The relay accepts it only if both are current. Otherwise, a device that was added or revoked in the meantime could be forgotten, and the second device starts again from the current state.

### What a revoked device keeps

It keeps what it has already downloaded. This is true of any device that was offline, in either mode. It also keeps the name key, which opens nothing. See [The name key](#the-name-key).

When it connects, the relay answers with the signed revocation, and with no other new entry. The device verifies the signature, so a relay can't only claim that it was revoked, and then doesn't connect again. If it is connected at the moment of the revocation, it gets the same message, and the relay closes the connection. Trilium then shows when and on which device it was revoked, and that its notes are still there. Before it signs, the revoking device also shows which devices the revoked one has added, so that the user can revoke them too.

If the relay is restored from a backup made before the revocation, the device can connect again until another device brings the revocation back. See <a class="reference-link" href="Backups%20and%20restores.md">Backups and restores</a>.

## Where a device keeps its keys

Except for protected notes, `document.db` holds the notes in plain text, so whoever has this file can read them. It must not also hold keys that open what is written later, or that let somebody act as the device. It is copied too often for this: into backups, into bug reports, and into anonymized copies.

Only the private halves of the **device keys** are therefore kept outside the database, or encrypted under a key outside it. They are enough to protect the others:

| Key | In the database | Opened with |
| --- | --- | --- |
| Device keys | Only the public halves | See the next table |
| Name key, and all generations of the scope keys | Encrypted for the encryption key of the device, as they arrived from the relay. The first device encrypts them for itself. | The device keys, at each start. They are then only in memory. |
| Owner key | As in the list of devices: encrypted by the password, and for the recovery key | The password or the recovery key |
| Chunk keys | In plain text, in the values of `content` | Nothing. They open only blobs that the database holds too, or that it can download. |
| Recovery key | Never | The user keeps it. |

Where the device keys are depends on the platform:

| Platform | Place |
| --- | --- |
| Server, desktop | The keyring, with the owner `trilium:sync`. It encrypts its items in the table `keyring`, and keeps its own key outside the database, in `keyring.json`. The keyring of the operating system or a password can protect this key. |
| Standalone, mobile | IndexedDB, encrypted with an AES key that can't be exported. These platforms have no keyring. See [In the browser](#in-the-browser). |

A server in trusted mode also keeps its owner key in the keyring.

### In the browser

IndexedDB holds two things: an AES-GCM key with `extractable: false`, and the private halves of the device keys, encrypted with it by `wrapKey()`. At each start, `unwrapKey()` gives them back as keys that can't be exported. Only when they are created can they be exported, for as long as it takes to encrypt them.

The device keys aren't stored in IndexedDB directly, as WebKit can't read an X25519 key back: `structuredClone()` fails, and the request to IndexedDB can stay without an answer. The [fix](https://github.com/WebKit/WebKit/pull/77448) was merged in November 2026, and older versions of iOS keep the bug.

With `extractable: false`, a script can use the keys, but can't read them. This matters because a script that runs in the page, through a vulnerability or as a frontend script of the user, can open the same IndexedDB as the worker.

It limits the damage, but doesn't prevent it. While it runs, such a script can read the notes, sign as the device, and open the scope keys and send them away. Once the page is closed:

*   **It can't act as the device.** The relay answers only to a signature of the device key, so the stolen scope keys are of no use without a copy of the encrypted data.
*   **A revocation ends it.** The next generation of the scope keys is encrypted for devices whose private keys it doesn't have.

The owner key stays closed, unless the user types the password while the script runs.

If a target lacks Ed25519 or X25519 in WebCrypto, a library needs the private key as bytes. It is stored in the same way, but `decrypt()` gives its bytes to the worker. This keeps it out of a copied file, but not from a script in the page.

`extractable: false` applies only to scripts. The browser writes the key to its profile on the disk, where a program with access to the files of the user can read it. On Android, the system can also back up the data of the app, so IndexedDB is excluded from this.

### Copies of the database

| Copy | What it gives away |
| --- | --- |
| A backup, or `document.db` by itself | The notes, but no key that works without `keyring.json`, or the browser in which it was made. The encrypted owner key is in it, so a weak password can be guessed, as with protected notes today. |
| The whole data directory | Everything, if `keyring.json` isn't protected. This is the default on a server, and on a Linux desktop without a keyring. The copy can then act as the device until it is revoked. |
| An anonymized copy | Nothing. It contains none of the tables of Sync v2. |

Anonymization must remove these tables completely, and not only the keys. The outbox holds titles and values, the table of registers holds hashes by which a short title can be guessed, and a chunk key opens a blob on the relay. Today, `anonymization.ts` empties the table `keyring` and blanks `documentSecret`, but a new table is copied unless it is added there. A test therefore fails if a table of Sync v2 is left in a copy.

Keys are never written to the log or into an error message, as with the keyring today.

### If the device keys don't open

The keyring can be locked, for example because its password is missing, or `keyring.json` can be lost. The notes and the editor keep working, and changes wait in the outbox. Trilium says that synchronization is paused, and why.

*   **If the keyring is unlocked again**, the device continues.
*   **If the keys are lost**, as after a reset of the keyring, the device is paired again and gets a new ID. It keeps its data and its outbox, like [a restored device](Backups%20and%20restores.md). The user should revoke the old entry. The dialog that resets the keyring says this first.
*   **A server in trusted mode** also loses its owner key. The user enters the [recovery key](#the-recovery-key) on it, as in [Lost keys](#lost-keys).

## Crypto in core

Encryption goes through `getCrypto()`, so that core stays free of Node built-ins. WebCrypto must support AES-GCM, Ed25519 and X25519 on every target: Node, Electron, the worker of the standalone version and the WebViews of Android and iOS. A library loaded on demand covers a target that lacks one of them.

| Target | Ed25519 | X25519 |
| --- | --- | --- |
| Node 22 and 24, Electron 45 (main process) | Yes | Yes |
| Chromium and the Android WebView | From 137 | From 133 |
| Firefox | From 129 | From 130 |
| Safari and the WebView of iOS | From 17.0 | From 18.4 |
| Cloudflare Workers | Yes | Yes |

AES-GCM and HKDF work on all of them. The library is needed on these devices:

*   **iOS 16.0 to 18.3**, as the mobile app supports iOS from 16.0.
*   **Android with a WebView from 109 to 136.** The WebView is updated through the Play Store, so this mostly concerns devices without it. Before 109, the database of the standalone version doesn't work either, as it needs `createSyncAccessHandle()`.

`@noble/curves` adds 14 KB (compressed) for both algorithms, and the standalone version already uses `@noble/ciphers` and `@noble/hashes`. It is between 4 and 20 times slower than WebCrypto: on a desktop, a verification takes 0.2 to 0.8 ms instead of 0.03 to 0.06 ms. The device chooses for each algorithm by generating a key, not by the version of the browser.

WebCrypto is asynchronous, but `transactional()` isn't, so nothing is encrypted, decrypted, signed or verified inside a transaction of the database:

*   **When a device writes**, the outbox holds the names and the values as they are, like the rest of the database. The device encrypts and signs a change when it sends it.
*   **When it receives a part of the stream**, it verifies and decrypts all changes first, and then applies them in one transaction. The user can edit a note in between, so the device looks for pending writes inside the transaction.
*   **Hashes and register keys** are needed inside transactions. `createHash()` and `hmac()` of `getCrypto()` are synchronous.

## Lost keys

If every device of a document is lost, its data can be restored from a blind relay only with the recovery key. It is a random value from which two pairs are derived: one to receive the owner key and every scope key, and one to sign in to the relay. The list of devices holds their public halves, in an entry that belongs to no device.

1.  The user enters the recovery key on a new device, together with the URL of the relay and the ID of the document, which are saved with it.
2.  The device signs in, opens the owner key and the scope keys, and adds itself to the list of devices.
3.  The user sets a new password, and revokes the lost devices.

In trusted mode, the server holds the data, and an admin can help a member who lost their devices or their password.

## What the relay still sees

The time of each change, the padded size of each segment, the padded size of each blob, which registers share a chunk, how many registers it writes, how often each register is written, which registers belong to the same entity, which entities belong to the same note, such as its attributes and the branches below it, which registers a change reads, and the size of each scope. The reads reveal which entities are related, such as a note and its parent, but not what they are. It doesn't see IDs, titles or content.

## A relay in bad faith

A relay can't read, forge or move values. It can't send an old change as a new one either: the change is signed together with its base and its counter, which no longer match what the devices have. See _Checking each change_ in <a class="reference-link" href="Checks.md">Checks</a>.

It can still:

*   Withhold or delay changes.
*   Reject changes to slow a device down.
*   Show different histories to different devices.
*   Claim that it was restored from a backup, to drop recent changes. The devices bring them back, and tell the user each time.

Devices detect different histories, as every change carries the log hash of the device that made it, signed. A device that has another hash for the same sequence number knows that the relay forked the log. A snapshot is signed by the device that made it, so the relay can withhold it, but can't alter it. See <a class="reference-link" href="Checks.md">Checks</a>.

A relay that keeps two devices apart completely, so that none of them ever receives a change of the other, can't be detected by this. To the user, it looks like a device that no longer synchronizes.