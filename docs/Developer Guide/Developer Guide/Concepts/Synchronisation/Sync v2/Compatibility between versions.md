# Compatibility between versions
In Sync v2, devices with different versions of Trilium synchronize the same document. This replaces the same `syncVersion` that v1 requires of every device.

## The relay doesn't look at the content

A blind relay can't read the values of a change, so it never refuses a change because of its format. A trusted relay refuses a change only for the rules of the server, never for an unknown field.

## Replicas keep what they can't apply

A value that the device doesn't know isn't dropped. The device keeps it, and applies it after an update. In v1, a skipped change causes a permanent mismatch.

## Minimum reader version

Every value has a `minReaderVersion`, the oldest version of Trilium that can read it and save it again without losing anything. It belongs to the value and not to the change, so that a new format of the content doesn't hide a new title in the same change.

The version is raised only for the values that need it. If a new version of the text editor adds a new kind of block, only the notes that contain such a block have a higher `minReaderVersion`, and older devices can still edit all others.

It must be raised when an older version would lose something, not only when it would fail. The text editor, for example, drops elements that it doesn't know. An older device could open such a note, and would remove the new blocks at the next save.

## Registers that a device can't read

If a device is older than the `minReaderVersion` of a value, or doesn't know the register at all, it can't read this register. The register is then **read-only** on this device. Otherwise, the device could base an edit on a value that it can't read and replace it. The relay would accept this, as the base is correct.

### What the device keeps

| Register | In the database | What the user sees |
| --- | --- | --- |
| `content` | The new blob, as its bytes can be stored without reading them | A message instead of the note: _This note was changed with a newer version of Trilium. Update Trilium to open it._ |
| Another known register, such as the value of a label or an option | The last value that the device could read, as code reads it directly | The old value, which can't be edited |
| A register or a kind of entity that the device doesn't know | Nothing | Nothing |

In all cases, the table of registers keeps the head and the encrypted value, with its `minReaderVersion` and `dataVersion`. The heads and the hashes therefore stay the same as on the other devices. The rest of the change is applied as usual.

The user is asked once to update Trilium, not for each note.

### What the device can still do

Only what would replace or misuse the value is blocked:

| Action on a note whose content can't be read | Allowed |
| --- | --- |
| Changing the title, the labels or the position, moving, cloning | Yes, as these are other registers |
| Deleting, restoring and erasing it | Yes. None of them needs the value. |
| Editing the content, or restoring an old revision | No |
| Changing the type | No, as the content would be read in another way |
| Protecting or unprotecting it | No, as every value must be encrypted again. This is also blocked if the note has a register that the device doesn't know, which would stay readable. |
| Duplicating it | No, as the copy would lack what the device doesn't know |

*   **The check is where entities are saved**, like the one for protected notes without the protected session. Scripts and ETAPI get an error.
*   **SQL is covered too.** When the outbox is written at the end of a transaction, a write to a read-only register makes the whole transaction fail. See _Finding what was written_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   **The relay doesn't check this**, as the version of a value is encrypted. Each device protects the values that it can't read from itself.

### An edit that was already made

A device that was offline can have edited a note before it receives the new value. The relay rejects the edit, as its base is old. The device can't merge, as it can't read the accepted version. This is resolved like any edit conflict without a merge: the accepted version stays, and the edit becomes a revision marked as a conflict, or the user is told which value was dropped. See <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a>.

### After an update

At the first start of the new version, after its migrations, the device goes through the values that it kept. It applies those that it can now read, without writing a change, and runs the data migrations that are newer than their `dataVersion`. The registers can then be edited again. Nothing is downloaded, except blobs that were missing.

### An example

The laptop has a newer version, with a new kind of block for text notes. The desktop is older.

| Device | What happens | Result |
| --- | --- | --- |
| Laptop | Adds the new block to _Recipes_, and renames the note to _Family recipes_ | One change with two values. Only the content has a higher `minReaderVersion`. |
| Desktop | Receives the change | It shows the new title, and the message instead of the content. |
| Desktop | The user adds the label `#cooking`, and moves the note | Both are pushed as usual. |
| Desktop | A script sets the content of the note | The script gets an error. Without the rule, the new block would be gone on all devices. |
| Desktop | Is updated | It opens the note with the new block. |

### From the first version

A version without these rules would overwrite what it can't read, and a later version can't prevent it. The rules must therefore be in the first release of Sync v2, even if no value needs them yet.

## What a device changes by itself

Some code changes shared data without the user: it maintains the built-in notes, migrates data to a new format, and repairs inconsistencies. This code differs between versions. Without rules, two devices could undo each other's changes again and again, or make the same change twice.

### Built-in notes

`checkHiddenSubtree()` creates the built-in notes, such as the templates and the launchers, and makes them match the definition in the code. It runs at the start and every few hours. If a new version changes a template, an older device would put the old one back, and the new version would change it again. An older device could also create a note again that the new version removed.

Only the newest version therefore maintains these notes. The synced option `builtInNotesVersion` holds the newest version of Trilium that has checked them:

| The version of the device | What the device does |
| --- | --- |
| Newer than the option | It updates the built-in notes and the option, in one change. |
| The same | It repairs what is missing or wrong. The change reads the option. |
| Older | It leaves the built-in notes as they are. |

*   **A device that was offline can be wrong about the newest version.** As its change writes or reads the option, the relay rejects it if the option was raised in the meantime. The device then drops its change and takes the accepted values.
*   **Two devices with the same version write the same values**, so nothing is left to push for the second one. Built-in notes, their branches and their attributes have fixed IDs.
*   **An older device doesn't repair a damaged built-in note.** The repair waits until a device with the newest version runs. In the same way, built-in notes get their titles in a new display language from such a device.
*   **With several users, only the server and the devices of admins maintain these notes**, as members can't write the common scope. The server also maintains the launch bar of each user. See <a class="reference-link" href="Multiple%20users.md">Multiple users</a>.

### Migrations

A migration of the **schema**, such as a new table or index, stays on the device and isn't synchronized.

A migration of the **data** changes notes, attributes or synced options. As today, each device runs it when it is updated, even offline, so the code never meets the old format in its own database. Its result goes through the outbox like an edit, so it follows these rules:

*   **It gives the same result on every device.** An entity that it creates has a fixed ID, made of the number of the migration and of what it was created from. If two devices run the same migration on the same data, their values are equal, and nothing is left to push for the second one. With random IDs, each of them would add its own copy of an attribute.
*   **An edit wins over a migration.** If the relay rejects a migrated value because of an edit, the device takes the edit and migrates it again. This is never shown as a conflict.
*   **It can run again on a few entities.** An older device keeps sending data in the old format. Each change has a `dataVersion`, the number of the last data migration of its device. A device with a newer one runs the migrations in between on the entities of the change, and pushes the result.
*   **It runs after the migrations of the schema**, once the triggers that fill the outbox exist. An `UPDATE` in SQL that runs before them doesn't reach the outbox. See <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   **It writes one change for each note**, so that an edit of one note doesn't reject the migration of all others.

Older devices receive the migrated data too. If they can't read it, the migration raises the `minReaderVersion` of the values it writes, which makes them read-only on those devices.

### Repairs

The consistency checks repair shared data, for example a branch without a parent. An older device can't tell damage from something that it doesn't know, such as a new type of note. It therefore only reports what it finds, and leaves repairs to a device with the version in `builtInNotesVersion` or a newer one, which holds the same data. No device runs the checks before it is up to date. See _When a device is up to date_ in <a class="reference-link" href="Transport.md">Transport</a>.

### An example

The laptop is updated to a version that changes the template of a collection, and converts a label of every board. The desktop keeps the older version for a month:

| Device | What happens | Result |
| --- | --- | --- |
| Laptop | It starts with the new version | It pushes the new template with the option, and the converted label of each board. |
| Desktop | It starts, and finds a template that differs from its own definition | The option is newer than its version, so it leaves the template as it is. |
| Desktop | The user creates a board, with the label in the old format | The laptop receives the change with an older `dataVersion`, converts the label and pushes it. |
| Desktop | It is updated, and runs the migration | All labels are already converted, so it pushes nothing. |

## Merges

A merge runs on one device only, the one whose change was rejected. Its result is an ordinary change. Merge code can therefore differ between versions without making devices differ.