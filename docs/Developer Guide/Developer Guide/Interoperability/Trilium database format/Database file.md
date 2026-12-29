# Database file
A Trilium document is an ordinary SQLite 3 database. The file as a whole isn't encrypted, and it needs no extension and no special build of SQLite, so every SQLite library since version 3.7.0 can open it.

| Property | Value |
| --- | --- |
| File name | `document.db` |
| Text encoding | UTF-8 |
| Page size | 4096 bytes. A document that was created in the mobile app or in the standalone version has 8192 bytes. |
| Journal mode | WAL, the _write-ahead log_ of SQLite |
| `application_id`, `user_version` | `0`: Trilium doesn't use them |

A reader must not depend on the page size or on the journal mode. A copy that another program made, for example, is often not in the WAL mode. Trilium still opens it, and changes it to WAL, so a writer doesn't have to set the mode.

## The files

In the WAL mode, SQLite writes changes to a second file first. While Trilium runs, a document has three files:

| File | Content |
| --- | --- |
| `document.db` | The database, without the latest changes |
| `document.db-wal` | The latest changes, not yet copied into the database |
| `document.db-shm` | An index of the changes. SQLite creates it again when it is missing. |

Trilium merges the changes into `document.db` when it stops, and the two other files disappear. After a crash, they stay. The next program that opens the database then finds the changes in them.

> [!WARNING]
> `document.db` and `document.db-wal` belong together. Someone who copies or keeps only `document.db` can lose the latest changes, without any error. An old `document.db-wal` is also dangerous: when another database takes the place of `document.db`, SQLite applies the old changes to it and damages it. A program that replaces the database must therefore remove the two other files as well.

## Opening the database

*   **To read**, open it in the read-only mode. Another program on the same computer can read while Trilium is running, and sees all the committed changes. When the two other files don't exist, SQLite creates them for reading too, so the folder must be writable. They stay there afterward.
*   **To read from a folder that isn't writable**, or that must not change, use the parameter `immutable=1` of a [URI file name](https://www.sqlite.org/uri.html). SQLite then ignores a `document.db-wal` file and doesn't notice any change of the database. Use this parameter only when there is no such file, and when no program changes the database while the reader has it open. If there is such a file, copy all the files to another folder while no program has the database open, and read the copy. In a folder that isn't writable, the read-only mode works too, with SQLite 3.22.0 or later, if `document.db-shm` is also there.
*   **To write**, stop Trilium first. SQLite would let both programs write, but Trilium [doesn't notice the changes](Writing%20to%20a%20database.md?bookmark=before-you-write).

### A document inside a browser

The mobile app and the standalone version use the same format, but keep the database in the private storage of the app or of the browser, the _origin private file system_. Other programs can't open it there, so use a backup from _Options_ → _Backup_ instead.

When Trilium no longer starts, a recovery program can still find the document on the disk. In a Chromium browser, it is below the folder `File System` of the browser profile. SQLite keeps it there in a pool of files with arbitrary names. Each of them has a header of 4096 bytes:

| Offset | Size | Content |
| --- | --- | --- |
| 0 | 512 | The name of the stored file in UTF-8, filled up with zero bytes. It is empty in a file that the pool doesn't use. |
| 512 | 4 | Flags |
| 516 | 8 | A checksum of the name and the flags |
| 4096 | The rest | The stored file, byte for byte |

Look for the two files that have the names `/trilium.db` and `/trilium.db-wal` in the header. Save each of them without its first 4096 bytes, as `document.db` and `document.db-wal` in the same folder.

After the user restored a backup, the names can be `/trilium.alt.db` and `/trilium.alt.db-wal` instead. Trilium then writes the name of the current database, such as `/trilium.alt.db`, as the only content of the file `trilium-current-database`. This file isn't in the pool, so it has no header, and on the disk its name is arbitrary too. If there is no such file, `/trilium.db` is the current database. Both databases exist only when a restore was interrupted, or when Trilium couldn't remove the previous one.

## Recognizing a Trilium database

Nothing in the header of the file identifies Trilium. A program can use the same checks that Trilium does before it restores a database:

1.  The file starts with 16 bytes: the text `SQLite format 3` and one zero byte.
2.  `PRAGMA quick_check` returns `ok`.
3.  The tables `options`, `notes`, `branches` and `blobs` exist.
4.  The option `initialized` is `true`, or the option `zoomFactor` exists, which Trilium creates only when it opens a database after the setup. In any other database, Trilium assumes that the setup wasn't finished, and starts it again. A program must never leave a database in this state, because the setup deletes all the tables when the user creates a new document or connects to a synchronization server. A recovery program can still find notes in such a database.
5.  The option `dbVersion` is a whole number that the program [supports](../Trilium%20database%20format.md?bookmark=versions).

## The data directory

The desktop app and a server keep `document.db` in the _data directory_ of Trilium. This is the folder in the environment variable `TRILIUM_DATA_DIR`. Without the variable, it is the first of these that applies:

1.  The folder `trilium-data` in the home folder of the user, if it exists.
2.  The folder `trilium-data` in the folder for application data: `%APPDATA%` on Windows, `~/.local/share` on Linux, and `~/Library/Application Support` on macOS.
3.  The folder `trilium-data` in the home folder, when there is no folder for application data.

The environment variable `TRILIUM_DOCUMENT_PATH` sets another path for the database file only. For more information, see [Data directory](https://docs.triliumnotes.org/user-guide/setup/data-directory) in the User Guide.

Some packages of Trilium set `TRILIUM_DATA_DIR` themselves:

| Package | Data directory |
| --- | --- |
| Docker | `/home/node/trilium-data` in the container, usually a folder or a volume of the host |
| Flatpak | `~/.var/app/org.triliumnotes.Trilium/data/trilium-data`. It uses `~/.local/share/trilium-data` only when the first folder doesn't exist and the user gave the app access to the second one. |
| The desktop app, started with the script `trilium-portable` | `trilium-data` beside the program |

All notes are in the database. Data of the user that isn't in the database can only be in these files:

| File or folder | Content |
| --- | --- |
| `transcription-recordings` | The sound recordings of transcribed meetings, if the user chose to keep them |
| `document.db.pre-restore` | The previous database, while Trilium replaces it with a backup. The empty file `document.db.restore-in-progress` marks a replacement that isn't finished. If both files exist when Trilium starts, it deletes `document.db` with its two other files, and renames `document.db.pre-restore` to `document.db`. |
| `tmp` | Files that the user opened in another program. Trilium deletes them when it stops. After a crash, they can have changes that aren't in the database. |

The rest belongs to one installation, and a program that reads the notes doesn't need it:

| File or folder | Content |
| --- | --- |
| `backup` | The [backups](#backups-and-copies). The environment variable `TRILIUM_BACKUP_DIR` can name another folder, and so can the option `customDbBackupDir` in the desktop app. |
| `backup-passphrase.bin` | The password of encrypted backups in the desktop app. Only the same user account on the same computer can read it. |
| `config.ini`, `security.json` | The configuration of the installation |
| `session_secret.txt` | The key that signs the browser sessions of a server |
| `second_factor_key.txt` | The key of the second factor for signing in to a server. The [options](Option%20reference.md?bookmark=password-and-signing-in) of the second factor are encrypted with it. |
| `keyring.json` | The key that decrypts the values of the [`keyring` table](Tables.md?bookmark=local-tables). On a server, it is in clear text unless the user set a password for it. In the desktop app, the operating system usually encrypts it. |
| `anonymized-db` | [Copies without the content of the notes](#backups-and-copies) |
| `log`, `ocr-cache`, `resources`, and others | Working files |

## Backups and copies

Trilium creates backups in the folder `backup`, with fixed names such as `backup-daily.db`, `backup-weekly.db`, `backup-monthly.db` and `backup-now.db`. Each is a complete database in one file. However, content that the device [hasn't downloaded](Reading%20a%20database.md?bookmark=preserving-a-document) is missing in the backup too. When the user turned on compression or encryption for backups, the extension is `.tnbackup`, and the database is inside a container: see <a class="reference-link" href="../Trilium%20Backup%20Container%20(.tnbackup)%20file%20format.md">Trilium Backup Container (.tnbackup) file format</a>. The mobile app and the standalone version always create such a container.

The file of a backup is marked as a database in the WAL mode, although no `-wal` file belongs to it. SQLite therefore creates the two other files beside it, unless a program opens the backup [with `immutable=1`](#opening-the-database).

The files in the folder `anonymized-db` aren't backups. Trilium creates them for reports about problems, and replaces the content of notes, revisions and attachments with the word `text`. A copy with `light` in its name still has the titles, the attributes and the scripts in JavaScript. In a copy with `full`, the scripts and the titles are replaced as well, except for the titles `root`, `_hidden` and `_share`. The attributes remain as rows: most built-in labels, such as `#archived`, keep their name and value, and every other label has the name `name` and the value `value`. A relation keeps its target, and gets the name `name` if it isn't built in. In both kinds of copies, the option `documentSecret` is `anonymized`.

To copy a database in a program, use one of these ways. The first two also work while Trilium is running:

*   The statement `VACUUM INTO 'copy.db'`, which needs SQLite 3.27.0 or later, writes a new database in one file. It fails inside a transaction, and when the file already exists and isn't empty. The statement leaves out the free pages, so the copy is smaller and has no remains of titles and content that were erased. The [deleted rows](Deleting%20and%20erasing.md) are still in it, with their content.
*   The [backup API](https://www.sqlite.org/backup.html) of SQLite copies the database page by page.
*   When no program has the database open, copy the files. If `document.db-wal` exists, copy it too.

To open a copy with Trilium, restore it as a backup during the setup of a new installation. The desktop app, the mobile app and the standalone version also offer this in _Options_ → _Backup_. Another way is to put the copy into an empty data directory with the name `document.db`.

> [!WARNING]
> A copy has the same identity as the original. When Trilium opens a copy of a document that synchronizes, it starts to synchronize after 5 seconds. An old copy then receives everything that changed since it was made, and test data in a copy reaches the other devices. To prevent this, start Trilium with the environment variable `TRILIUM_SYNC_SYNCSERVERHOST=disabled`. In the mobile app and the standalone version, which have no such variable, write an empty value into the option `syncServerHost` before you open the copy. In a desktop app and on a server, the empty value isn't enough when an environment variable or the file `config.ini` [names a server](Option%20reference.md?bookmark=synchronization).

## Giving a copy to somebody else

A document has data that gives access to other systems, or that the user no longer sees. Remove it from a copy that somebody else gets:

| What to remove | How |
| --- | --- |
| The access tokens of other programs | Delete the rows of `etapi_tokens`. |
| The data of the device: sessions, the OpenID account, secrets, and the notes that the user opened last | Delete the rows of the [local tables](Tables.md?bookmark=local-tables). |
| The identity of the document, which other devices use to synchronize | Write new random values into the options `documentId` and `documentSecret`, as in [a new document](Writing%20to%20a%20database.md?bookmark=creating-a-database). |
| The synchronization server | Write an empty value into the options `syncServerHost` and `syncProxy`, and `0` into `lastSyncedPull` and `lastSyncedPush`. |
| The keys of AI and search providers, in clear text | Write `[]` into the option `llmProviders`. A database from an earlier version can also have the options `openaiApiKey`, `anthropicApiKey`, `voyageApiKey` and `openaiEmbeddingApiKey`: delete them. |
| The access tokens of OCR providers, in clear text | Write an empty value into the options `ocrPaddleAccessToken` and `ocrOpenAiCompatibleAccessToken`. |
| The second factor for signing in to a server | Write an empty value into the options `totpEncryptionSalt`, `totpEncryptedSecret`, `totpVerificationHash`, `totpLastUsedStep`, `totpWrongCodeCount`, `recoveryCodesEncrypted`, `recoveryCodeSecurityKey`, `recoveryCodeInitialVector` and `secondFactorState`, and `false` into `encryptedRecoveryCodes`. |
| Saved signatures, and the settings of plugins | Write `{}` into the option `pdfSignatures`, and an empty value into the options whose names start with `plugin:`. |
| Folders and text that the user entered in the settings | Write an empty value into the options `customDbBackupDir` and `textNoteVimStartupCommands`, and `[]` into `openNoteContexts` and `textNoteCustomReplacements`. A database from before v0.50 can also have the option `username`: delete it. |
| The password, when the copy has no protected notes | Write an empty value into the [four password options](Protected%20notes.md?bookmark=keys). With their values, somebody can try passwords without a limit. |
| Notifications | Delete the rows of the [five tables of notifications](Tables.md?bookmark=notifications). |
| Deleted notes | [Erase](Deleting%20and%20erasing.md?bookmark=erasing) the deleted rows. |
| Earlier versions of the notes, with text that the user removed | [Erase](Deleting%20and%20erasing.md?bookmark=erasing) the rows of `revisions`, with their attachments. |
| Files and pictures that the notes no longer use | [Erase](Deleting%20and%20erasing.md?bookmark=erasing) the attachments with a date in `utcDateScheduledForErasureSince`. |
| AI chats, SQL consoles and searches that the user didn't put into the tree | Look under `_hidden`: see [User data in built-in notes](Built-in%20notes.md?bookmark=user-data-in-built-in-notes). |
| Secrets in attributes | Look for labels such as `shareCredentials`, which has a user name and a password. A note with the label `notificationChannel` or `disabled:notificationChannel` has the settings of a notification channel in its other labels, for example the URL or the token of a service. |

If the values of the second factor stay in a copy, nobody can sign in to it on another server, unless that server starts with the environment variable `TRILIUM_RESET_SECOND_FACTOR`.

At the end, do these two steps in this order:

1.  Remove [all unused blobs](Content%20storage.md?bookmark=unused-blobs). Until then, the content of the erased notes, revisions and attachments is still in the table `blobs`.
2.  Run `VACUUM`. Until then, the removed data can still be in the free pages of the file.

Because the copy has a new identity, the entity changes of the deleted rows don't matter: Trilium removes them at its next [check of the database](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs).