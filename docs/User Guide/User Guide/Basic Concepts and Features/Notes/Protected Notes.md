# Protected Notes
Trilium is designed to store a wide variety of data, including sensitive information such as personal journals, credentials, or confidential documents. To safeguard this type of content, Trilium offers the option to protect notes, which involves the following measures:

*   **Encryption:** Protected notes are encrypted using a key derived from your password. This ensures that without the correct password, protected notes remain indecipherable. Even if someone gains access to your Trilium [database](../../Advanced%20Usage/Database.md), they won't be able to read your encrypted notes.
*   **Time-limited access:** To access protected notes, you must first enter your password, which decrypts the note for reading and writing. However, after a specified period of inactivity (10 minutes by default), the note is unloaded from memory, requiring you to re-enter your password to access it again.
    *   The session timeout is extended automatically while you're interacting with the protected note, so if you're actively editing, the session remains open. However, if you switch to an unprotected note, the session timer starts, and the session expires after 10 minutes of inactivity unless you return to the protected notes.
*   **Protection scope:** Protected notes ensure the confidentiality of their content and partially their integrity. While unauthorized users cannot read or edit protected notes, they can still delete or move them outside of the protected session.

## Using Protected Notes

By default, notes are unprotected. To protect a note, simply click on the shield icon next to the note's title, as shown here:

![example animation of unlocking protected notes](Protected%20Notes_protecting-note.gif)

To protect or unprotect a whole subtree at once, right-click its top note in the note tree and choose _Protect subtree_ or _Unprotect subtree_. If no protected session is running, a dialog explains what the action does and asks for your password, so you don't have to start a protected session beforehand.

### Setting a password

Protected notes need a password. If none is set yet, protecting a note, or opening a protected one, shows a dialog with a single button that leads to <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Password & Auth_. There, _Change password_ sets the password that encrypts protected notes; the same page changes it later, resets it, and sets how long a protected session stays open.

The Android app and the standalone build show the page too, with the password settings alone: these builds have no sign-in, so the sign-in method, two-factor authentication and the records of past sign-ins are not shown.

### Removing protection

Unprotecting decrypts the notes: their content, attachments and revisions are stored without encryption from then on, also in backups and on the sync server. Because of this, _Unprotect subtree_ always asks for confirmation first, even while a protected session is running.

## What is Encrypted?

Trilium encrypts the data within protected notes but not their metadata. Specifically:

**Encrypted:**

*   Note title
*   Note content
*   Images
*   File attachments

**Not encrypted:**

*   Note structure (i.e., it remains visible that there are protected notes)
*   Metadata, such as the last modified date
*   [Attributes](../../Advanced%20Usage/Attributes.md)

## Encryption Details

The following steps outline how encryption and decryption work in Trilium:

1.  The user enters a password.
2.  The password is passed through the [scrypt](https://en.wikipedia.org/wiki/Scrypt) algorithm along with a "password verification" [salt](https://en.wikipedia.org/wiki/Salt_\(cryptography\)) to confirm that the password is correct.
3.  The password is then processed again through scrypt with an "encryption" salt, which generates a hash.
    *   Scrypt is used for [key stretching](https://en.wikipedia.org/wiki/Key_stretching) to make the password harder to guess.
4.  The generated hash is used to decrypt the actual _data encryption key_.
    *   The data encryption key is encrypted using [AES-128](https://en.wikipedia.org/wiki/Advanced_Encryption_Standard) with a random [IV](https://en.wikipedia.org/wiki/Initialization_vector).
    *   The data encryption key is randomly generated during the [database](../../Advanced%20Usage/Database.md) initialization and remains constant throughout the document’s lifetime. When the password is changed, only this key is re-encrypted.
5.  The data encryption key is then used to decrypt the actual content of the note, including its title and body.
    *   The encryption algorithm used is AES-128 with [CBC mode](https://en.wikipedia.org/wiki/Block_cipher_mode_of_operation), where a unique IV is generated for each encryption operation and stored with the cipher text.

```mermaid
flowchart TD
    password(["Password"]) -->|"scrypt, verification salt"| verification["Verification hash"]
    password -->|"scrypt, encryption salt"| derived["Password-derived key"]
    derived -->|"decrypts (AES-128)"| dataKey["Data encryption key"]
    dataKey -->|"decrypts (AES-128-CBC)"| content["Title and content<br>of each protected note"]
```

## When the key of the protected notes cannot be read

Trilium can report that the password is right but the key of the protected notes cannot be read. This happens when the stored data encryption key was replaced, for example by a sync peer that wrote one of its own. Do not reset the password: a reset replaces the key on every device, and the protected notes are then lost for good.

The original key comes back only when it is written again, since the replaced one is newer than any backup. To do so, on one device:

1.  Stop the device from syncing, for example by disconnecting it from the network.
2.  Restore a [backup](../../Installation%20%26%20Setup/Backup.md) made before the key stopped opening.
3.  Change the password in <a class="reference-link" href="../UI%20Elements/Options.md">Options</a> → _Password & Auth_. The new password can be the same as the old one: the change writes the key again.
4.  Let the device sync again. The key it wrote reaches every other device.

## Sharing Protected Notes

Protected notes cannot be shared in the same way as regular notes. Their encryption ensures that only authorized users with the correct password can access them.