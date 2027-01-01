# Compatibility between versions
In Sync v2, devices with different versions of Trilium synchronize the same document. This replaces the same `syncVersion` that v1 requires of every device.

## The relay doesn't look at the content

A blind relay can't read the values of a change, so it never refuses a change because of its format. A trusted relay refuses a change only for the rules of the server, never for an unknown field.

## Replicas keep what they can't apply

A change with a kind or a field that the device doesn't know isn't dropped. The device keeps it, and applies it after an update. In v1, a skipped change causes a permanent mismatch.

## Minimum reader version

Every change has `minReaderVersion`, the oldest version of Trilium that can apply it. A device older than that knows that it is behind, and asks the user to update it.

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

### Migrations

A migration of the **schema**, such as a new table or index, stays on the device and isn't synchronized.

A migration of the **data** changes notes, attributes or synced options. As today, each device runs it when it is updated, even offline, so the code never meets the old format in its own database. Its result goes through the outbox like an edit, so it follows these rules:

*   **It gives the same result on every device.** An entity that it creates has a fixed ID, made of the number of the migration and of what it was created from. If two devices run the same migration on the same data, their values are equal, and nothing is left to push for the second one. With random IDs, each of them would add its own copy of an attribute.
*   **An edit wins over a migration.** If the relay rejects a migrated value because of an edit, the device takes the edit and migrates it again. This is never shown as a conflict.
*   **It can run again on a few entities.** An older device keeps sending data in the old format. Each change has a `dataVersion`, the number of the last data migration of its device. A device with a newer one runs the migrations in between on the entities of the change, and pushes the result.
*   **It runs after the migrations of the schema**, once the triggers that fill the outbox exist. An `UPDATE` in SQL that runs before them doesn't reach the outbox. See <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   **It writes one change for each note**, so that an edit of one note doesn't reject the migration of all others.

Older devices receive the migrated data too. If they can't read it, the migration raises the `minReaderVersion` of its changes.

### Repairs

The consistency checks repair shared data, for example a branch without a parent. An older device can't tell damage from something that it doesn't know, such as a new type of note. It therefore only reports what it finds, and leaves repairs to a device with the version in `builtInNotesVersion` or a newer one, which holds the same data.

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