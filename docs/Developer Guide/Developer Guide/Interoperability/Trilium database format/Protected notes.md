# Protected notes
Trilium encrypts the title and the content of a protected note. The key that decrypts them is in the database too, encrypted with a key that comes from the user's password. A program that asks the user for the password can therefore read and write protected notes without Trilium.

A row is protected when its `isProtected` column is `1`. The tables with this column are `notes`, `attachments` and `revisions`.

## What is encrypted

| Column | Encrypted when |
| --- | --- |
| `notes.title` | `notes.isProtected` is `1` |
| `attachments.title` | `attachments.isProtected` is `1` |
| `revisions.title` | `revisions.isProtected` is `1` |
| `blobs.content` | The row that refers to the blob is protected |
| `blobs.textRepresentation` | The row that refers to the blob is protected, and the column isn't `NULL` |
| `notification_private_texts.content` | Always, but only the two text fields of its JSON object, in [another format](#the-private-text-of-notifications) |

The [empty title](#values-that-need-an-exception) of a note isn't encrypted. The other data of a protected note is readable without the password: its attributes, its branches, its type and MIME type, its dates, and the `description` of its revisions.

The `blobs` table has no column that marks a blob as encrypted. A reader knows it from the row through which it found the blob. One blob never belongs to a protected row and to an unprotected row at the same time, because the [blob IDs](#blob-ids-of-protected-content) of the two are different.

## Keys

Trilium encrypts all protected values with one random key, the _data key_. The data key is stored encrypted with the _password key_, which Trilium derives from the password each time the user enters it. The protected notes are then _unlocked_, until Trilium [locks them again](Option%20reference.md?bookmark=password-and-signing-in).

```mermaid
flowchart LR
    P([Password])
    VS[/passwordVerificationSalt/]
    DS[/passwordDerivedKeySalt/]
    P --> S1[scrypt]
    VS --> S1
    S1 --> VH[/passwordVerificationHash/]
    P --> S2[scrypt]
    DS --> S2
    S2 --> PK([Password key])
    PK --> D[AES-128-CBC]
    EK[/encryptedDataKey/] --> D
    D --> DK([Data key])
    DK --> V[Titles and content]
```

The password goes through scrypt twice, each time with a different salt. The first result only shows whether the password is right. The second result, the password key, opens the data key, and the data key opens the titles and the content. The four values in the database are [options](Options.md):

| Option | Value |
| --- | --- |
| `passwordVerificationSalt` | The salt of the verification hash: 32 random bytes in Base64, so 44 characters |
| `passwordVerificationHash` | The verification hash: 32 bytes in Base64 |
| `passwordDerivedKeySalt` | The salt of the password key: 32 random bytes in Base64 |
| `encryptedDataKey` | The data key, as an [encrypted value](#encrypted-values) under the password key |

When both `passwordVerificationHash` and `encryptedDataKey` are empty or missing, no password is set, and the database has no readable protected notes. When only `passwordVerificationHash` is empty, the hash was lost through a fault or through another device. The data key still exists, and the password that the document had before opens it. In this case, skip the check of the password, and never write a new data key.

### Deriving a key from the password

Both derivations use scrypt (RFC 7914) with the same parameters:

```
derive(password, salt) = scrypt(utf8(password), utf8(salt), N = 16384, r = 8, p = 1, length = 32)
```

*   The salt is the text of the option, not the bytes that it encodes. Use the 44 characters as they are, and don't decode their Base64.
*   The password is used as the user typed it. Trilium applies no Unicode normalization.

### Checking the password

The password is right when `base64(derive(password, passwordVerificationSalt))` equals `passwordVerificationHash`.

### Opening the data key

1.  Compute the password key: `derive(password, passwordDerivedKeySalt)`.
2.  [Decrypt](#decrypting-a-value) `encryptedDataKey` with the password key.

The result is the data key. If its checksum doesn't match, `encryptedDataKey` and `passwordDerivedKeySalt` don't belong to the same password, and no password opens the protected notes.

The data key has 16 random bytes. In a database whose password was set before v0.104.0, it has 24 bytes instead: the Base64 text of 16 random bytes. Both forms work in the same way, because only the first 16 bytes of a key are used for the encryption of values.

## Encrypted values

An encrypted value is text in Base64, with the standard alphabet and with padding. The bytes that it encodes are:

```mermaid
---
config:
  packet:
    bitsPerRow: 16
---
packet-beta
0-15: "IV (16 bytes)"
16-47: "Ciphertext (a multiple of 16 bytes)"
```

The initialization vector (IV) is 16 random bytes, new for each encryption. The ciphertext follows it, up to the end of the value. The ciphertext decrypts to a checksum of 4 bytes, the plain value, and the padding:

```mermaid
---
config:
  packet:
    bitsPerRow: 16
---
packet-beta
0-3: "Checksum"
4-26: "Plain value"
27-31: "PKCS#7 padding"
```

The checksum is the first 4 bytes of the SHA-1 hash of the plain value. An encrypted value has no length field and no version field, so the only way to recognize it is the `isProtected` column of its row.

### Encrypting a value

```
checksum   = first 4 bytes of sha1(plain)
iv         = 16 random bytes
ciphertext = aes128_cbc_encrypt(key = first 16 bytes of the key, iv, pkcs7_pad(checksum || plain))
value      = base64(iv || ciphertext)
```

`plain` is a sequence of bytes. For a title or for text content, it is the UTF-8 encoding of the text. For binary content, it is the content itself.

The value is stored as text, even when the plain content is binary. An encrypted blob therefore takes a third more space than its content.

### Decrypting a value

1.  Decode the Base64.
2.  Take the first 16 bytes as the IV, and the rest as the ciphertext.
3.  Decrypt the ciphertext with AES-128-CBC and the first 16 bytes of the key, and remove the PKCS#7 padding.
4.  Take the first 4 bytes of the result as the checksum, and the rest as the plain value.
5.  Compute the SHA-1 hash of the plain value. The value is valid when its first 4 bytes equal the checksum.

A wrong key usually fails in step 3, because the padding is invalid, and otherwise in step 5. When the [password is right](#checking-the-password) and a value still can't be decrypted, the data is damaged, or it was encrypted before a [reset of the password](#resetting-the-password).

### Values that need an exception

In a protected row, some values aren't encrypted, and some have a shorter IV. Trilium doesn't encrypt the empty title of a note: it stores an empty string, or the word `note` when the note was created without a title. The empty title of a revision is encrypted like any other value. When the user removes the title of a protected note, the old encrypted title stays in the row. Earlier versions also left other values unencrypted, or wrote an IV of 13 bytes.

Before decrypting a value, test it in this order:

1.  If it isn't valid [Base64](../Trilium%20database%20format.md?bookmark=notation) with a length that is a multiple of 4, it isn't encrypted. The stored value itself is the plain value.
2.  Decode the Base64. If the number of bytes is a multiple of 16, the IV is the first 16 bytes. Otherwise, it is the first 13 bytes, padded with three zero bytes at the end, and the ciphertext is everything after these 13 bytes.
3.  If the ciphertext is empty, or if its length isn't a multiple of 16, the value isn't encrypted either.

Trilium usually shows such a stored value unchanged. However, when the length of such a value is also possible for an encrypted one, Trilium can't open the note. A program that treats the database as untrusted input can show a warning instead of the value, because nothing proves that the value was written with the key.

An empty `content` is a different case. It means that the content is [missing on this device](Content%20storage.md?bookmark=empty-and-missing-content).

## Reading a protected row

1.  Decrypt the `title` with the data key, and decode the result as UTF-8.
2.  Read `blobs.content` through the `blobId` of the row. The column can be `TEXT` or `BLOB`: see [Storage classes of content](Content%20storage.md?bookmark=storage-classes-of-content). In both cases, its bytes are the characters of the Base64 text.
3.  Decrypt the content. Then decide between text and binary content [from the type and the MIME type](Content%20storage.md?bookmark=text-and-binary-content), as for any other note.
4.  If `textRepresentation` isn't `NULL`, decrypt it and decode it as UTF-8.

The title of a protected revision can be empty, because Trilium loses it when it saves the revision while the protected notes are locked, for example after the user changed its description. When Trilium later saves this revision again while the protected notes are unlocked, it writes the text `[protected]` as the title, encrypted like any other title. In both cases, a reader shows the title of the note instead.

Without the password, a program can still read everything that isn't in the [table of encrypted columns](#what-is-encrypted). A reader should show such a note with a placeholder instead of the title, as Trilium does with _\[protected\]_.

## Blob IDs of protected content

The [blob ID](Content%20storage.md?bookmark=blob-ids) of protected content comes from the plain content, with a fixed prefix in front:

```
blobId = first 20 characters of base64(sha512(prefix || plain)), with "+" as "X" and "/" as "Y"
prefix = t$[nvQg7q)&_ENCRYPTED_?M:Bf&j3jr_
```

The prefix is 33 ASCII characters, without a line break. Because of the prefix, the same content has one ID when it is protected and another when it isn't. Because the ID doesn't depend on the random IV, a note and its revisions can share a blob when their content is the same.

When a blob with this ID already exists, look at its content:

*   If the content is [missing on this device](Content%20storage.md?bookmark=empty-and-missing-content), write the encrypted content into the blob and change nothing else.
*   If you can decrypt the content, keep the blob. Its stored bytes are different, because of another IV, but the content is the same.
*   If you can't decrypt it, the blob is from before a [reset of the password](#resetting-the-password). Encrypt the content with the current data key, write it into the existing blob, and write the entity change of the blob again.

## Writing a protected row

*   Set `isProtected` to `1` and encrypt the title and the content with the data key. The type, the MIME type and the dates stay readable.
*   Give the content the [blob ID](#blob-ids-of-protected-content) that is computed with the prefix.
*   Protect the attachments and the revisions of a protected note too, and the attachments of its revisions. Trilium protects and unprotects all of them together with the note.
*   To change another column of a protected row, such as `blobId`, keep the stored title unchanged. The password isn't needed for that.
*   Write the [entity changes](Entity%20changes.md) as for any other row. For their hashes, see [Hashes of protected rows](Entity%20changes.md?bookmark=hashes-of-protected-rows).

### Protecting and unprotecting a note

To protect a note:

1.  Write its content again as a new, encrypted blob. If the old blob has a `textRepresentation`, encrypt this text too, and write it into the new blob, even when this blob exists already. A program can also leave the column `NULL`.
2.  Encrypt its title, and set `isProtected`.
3.  Do the same for its attachments, its revisions, and the attachments of its revisions.
4.  Remove each old blob that [no other row uses](Content%20storage.md?bookmark=unused-blobs), because its content is readable without the password. The bytes of the old title and of the old content [can stay in the file](Deleting%20and%20erasing.md?bookmark=erasing) after this.
5.  Notifications about the note can have its title in clear text, so [remove them](../Interacting%20with%20notifications%20at%20the%20database%20level.md?bookmark=removing-a-notification). Trilium keeps them instead, and makes them [sensitive](../Interacting%20with%20notifications%20at%20the%20database%20level.md?bookmark=sensitive-notifications): it moves the title and the description into the [private text](#the-private-text-of-notifications), and takes all other text out of `content`. A notification is about the note that its column `noteId` names, or else the last note of the path in its field `link`.
6.  Other notes can have the title and a part of the text of this note in their [reference links](Note%20types/Links%20and%20embeds.md?bookmark=reference-links), in clear text. Trilium doesn't change these links. A program can replace their text with `[protected]`.

To unprotect a note, write the decrypted titles and contents of the same rows, and set `isProtected` to `0`. The content then has its [ordinary blob ID](Content%20storage.md?bookmark=blob-ids) and [storage class](Content%20storage.md?bookmark=storage-classes-of-content) again. An empty title of a revision stays empty.

In both cases, the child notes and their descendants don't change, unless the program does the same with each of them. Trilium doesn't change deleted attachments either.

> [!WARNING]
> Attributes are never encrypted. Don't copy text from a protected note into a label. For the same reason, a program that derives data from protected content, such as an index, must not store it in clear text in the same database.

## Changing the password

The data key stays the same when the password changes, so no protected value is written again. To change the password:

1.  Create two new salts.
2.  Compute the new verification hash and the new password key.
3.  Encrypt the data key with the new password key.
4.  Write all four options in one transaction.

The options [synchronize](Options.md?bookmark=synchronized-options), so the new password also applies to the other devices.

To set the first password, create a data key of 16 random bytes, and write the four options in the same way. In a document without a password, they can be missing, or `isSynced` can be `0`. Write them with `isSynced` set to `1`, and do the same in their entity changes. A device whose own four options still have `0` [doesn't take them from another device](Options.md?bookmark=synchronized-options). For this reason, set the first password in the database of the device that created the document.

> [!WARNING]
> Never write a new data key into a database that has protected notes. Everything that was encrypted with the old key would be lost.

### Resetting the password

A user who forgot the password can reset it. Trilium then writes empty values into the four options, and the next password gets a new data key. The older protected notes stay in the database, but nothing in it opens them anymore. Only an older copy of the four options can still open them, together with the password of that time.

A protected note that was created after the reset can also have content that the new key doesn't open, because Trilium uses an existing blob with the same ID again. When its `blobId` is `9ZXTGKLU5MHajj0jPXJ5`, the content is empty.

## The private text of notifications

A notification about a protected note has its text in the `notification_private_texts` table. The `content` column is a JSON object with the field `v`, which is `1`, and the optional fields `title` and `description`. Each of the two is encrypted on its own, in this format:

```
encryptionKey = first 16 bytes of hmac_sha256(key = dataKey, "trilium:notification-key:v1")
macKey        = first 16 bytes of hmac_sha256(key = dataKey, "trilium:notification-mac:v1")

iv         = 16 random bytes
ciphertext = aes128_cbc_encrypt(encryptionKey, iv, pkcs7_pad(utf8(text)))
message    = part(utf8(notificationId)) || part(utf8(field)) || part(iv) || part(ciphertext)
tag        = first 16 bytes of hmac_sha256(macKey, message)
value      = base64(iv || ciphertext || tag)

part(x)    = length of x as 4 bytes, big-endian || x
```

*   `dataKey` is the complete data key here, with all its bytes.
*   `field` is `title` or `description`.
*   Check the tag before decrypting. A value whose tag doesn't match counts as absent.

The rows of notifications are described in <a class="reference-link" href="../Interacting%20with%20notifications%20at%20the%20database%20level.md">Interacting with notifications at the database level</a>.

## Test values

These values were computed by Trilium and by an independent implementation. The random bytes are fixed here, so that a program can compare its results:

| Value | Content |
| --- | --- |
| Password | `correct horse` |
| `passwordVerificationSalt` | `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` |
| `passwordDerivedKeySalt` | `ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=` |
| `passwordVerificationHash` | `mCPSqjoA0AsRPtHA28NKasS1UQXRK3Zs7Sq8fxMdtqw=` |
| Password key, in hexadecimal | `e3e5cfe03b7abff8e86ecd0bf0e33e52cf2522c194f098ea6afa5776ef20a976` |
| Data key, in hexadecimal | `000102030405060708090a0b0c0d0e0f` |
| IV of each value below, in hexadecimal | `a0a1a2a3a4a5a6a7a8a9aaabacadaeaf` |
| `encryptedDataKey` | `oKGio6SlpqeoqaqrrK2ur13wIl/cQXzmUDs2MIKxIRN5rl0uNqqubByjjU2THC0M` |
| The title `Secret title` | `oKGio6SlpqeoqaqrrK2ur9fPO61Y+bnYfQaw7KQNYv9ZNt+mujRPGGAdZOGkjezb` |
| The content `<p>Secret</p>` | `oKGio6SlpqeoqaqrrK2urwIhg+rrecrgBZ0MJmP0jc1YbfxjfIUqX+77CbrtHDJG` |
| The blob ID of this content | `Xu5oqBb4CddsB0aMTwUz` |
| The blob ID of empty protected content | `9ZXTGKLU5MHajj0jPXJ5` |

For the private text of a notification with the `notificationId` `YvyXuAX8TzMM0mx4hxbk0`, with the same data key and IV:

| Value | Content |
| --- | --- |
| `encryptionKey`, in hexadecimal | `fb40fb0f43fb10621996634e62126c02` |
| `macKey`, in hexadecimal | `54bacb19502f4c3fdf7f6b96a30fbc43` |
| The `title` field `The backup failed` | `oKGio6SlpqeoqaqrrK2ur3nioeemaJtnxb827go/4qjx0BhQmJns4rCQH7s//M4hDxW/NqaUv1GlWhf6e2olfA==` |