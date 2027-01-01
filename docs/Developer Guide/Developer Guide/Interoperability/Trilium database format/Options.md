# Options
The `options` table has the settings of the user and the state of the document. Each row is one option. The [Option reference](Option%20reference.md) lists them all, with their default values.

| Column | Type | Description |
| --- | --- | --- |
| `name` | Text | The primary key, such as `dbVersion` |
| `value` | Text | The [value](#values). An empty value is an empty string, never `NULL`. |
| `isSynced` | Integer | `1` for a [synchronized option](#synchronized-options) |
| `utcDateModified` | Text | When the option last changed. A synchronized option with the date `1970-01-01 00:00:00.000Z` still has its default value. The dates of `lastSyncedPull`, `lastSyncedPush` and the records of reminders can be older than their values, because Trilium only writes the value. In a [migrated](../Trilium%20database%20format.md?bookmark=versions) database, `totpEncryptionSalt`, `totpEncryptedSecret` and `totpVerificationHash` can have a date with `T` instead of the space. |

At each start, Trilium adds the options that are missing, with their default values. A new database must already have [some of them](Writing%20to%20a%20database.md?bookmark=creating-a-database). A database can also have [options that Trilium no longer uses](Option%20reference.md?bookmark=older-forms), because an earlier version created them. A reader ignores them.

## Values

Every value is text:

| Kind | Form | Example |
| --- | --- | --- |
| Boolean | `true` or `false` | `true` |
| Number | A decimal number, with a point as the decimal separator, and with a `-` before a negative number. A whole number can also end with `.0`, for example after the user changed it in the settings. | `600`, `2595.0`, `-1` |
| Choice | One word from a fixed list | `ckeditor-classic` |
| List or object | JSON | `["Ctrl+J"]` |
| Date and time | [UTC](Values.md?bookmark=dates-and-times) | `2026-12-26 10:01:58.669Z` |

An empty value usually means that the user didn't set the option.

## Options that a reader needs

Most options only change how Trilium looks and works. These ones matter for the data itself:

| Option | Meaning |
| --- | --- |
| `dbVersion` | The [version of the database](../Trilium%20database%20format.md?bookmark=versions) |
| `initialized`, `zoomFactor` | `initialized` is `true` when the [setup](Database%20file.md?bookmark=recognizing-a-trilium-database) is finished. A device that gets an existing document from a synchronization server writes this value after its first complete synchronization. With any other value, the notes can be incomplete, unless the option `zoomFactor` exists. |
| `passwordVerificationSalt`, `passwordVerificationHash`, `passwordDerivedKeySalt`, `encryptedDataKey` | The [keys](Protected%20notes.md?bookmark=keys) of protected notes |
| `syncIncomplete` | `true` while this device doesn't have all the rows of its synchronization server yet |
| `syncMaxBlobContentSize` | The size in bytes above which this device doesn't download [content](Content%20storage.md?bookmark=empty-and-missing-content). `0` means no limit. |
| `documentId`, `documentSecret` | The identity of the document: 16 random bytes each, in Base64. They are the same on all devices that synchronize with each other. A device that knows the secret can read the whole document from the server. |
| `firstDayOfWeek`, `firstWeekOfYear`, `minDaysInFirstWeek` | How [weeks are numbered](Calendars%2C%20tasks%20and%20reminders.md?bookmark=week-numbers) |
| `reminderTimeZone`, `reminderAllDayTime` | The time zone of all [reminders](Calendars%2C%20tasks%20and%20reminders.md?bookmark=reminders), and the time of a reminder for a whole day |
| `defaultContentLanguage`, `locale` | The language of the notes without the label `#language`: the first of the two that isn't empty |
| `pdfSignatures`, `textNoteCustomReplacements` | Data of the user that is in no note: the [saved signatures](Option%20reference.md?bookmark=saved-signatures) for PDF files, and the [text replacements](Option%20reference.md?bookmark=text-replacements) |

## Synchronized options

There are two kinds of options, and each name belongs to one of them:

*   A **synchronized option** has the same value on all devices, such as the four password options, the period after which deleted notes are erased, or the language of the interface.
*   A **device option** belongs to one device. Examples are the theme, the width of the panes, the keyboard shortcuts, the settings of the backups, and the state of the synchronization itself.

The column `isSynced` is `1` for a synchronized option and `0` for a device option. The entity change of the option has the same value in its own `isSynced` column. A few synchronized options can have `0` in both columns too, and Trilium then doesn't send them to the other devices: the four password options until the first password is set, and a few options in a database from an earlier version. A program must never change `isSynced`, except when it [sets the first password](Protected%20notes.md?bookmark=changing-the-password).

Trilium doesn't accept a device option from another device, except for `customDateTimeFormat`. It refuses this option, the password options, the options of plugins and unknown options only if its own row of the option has `0` in `isSynced`. An option that it accepts gets `1` in both columns.

When Trilium starts and finds a device option with `1` in one of the two columns, it sets both to `0` and resets most of these options to their default value. For example, `syncServerHost` becomes empty, so the device stops synchronizing.

## Changing an option

Update the value and the date, and write the [entity change](Entity%20changes.md?bookmark=writing-an-entity-change) with the `isSynced` of the option:

```sql
UPDATE options SET value = :value, utcDateModified = :utcNow WHERE name = :name;

INSERT OR REPLACE INTO entity_changes
    (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
SELECT 'options', name, :hash, 0, :random12, 'NA', :instanceId, isSynced, utcDateModified
FROM options WHERE name = :name;
```

*   `:hash` is the [hash of the row](Entity%20changes.md?bookmark=the-hash-of-a-row). For `:random12` and `:instanceId`, see [Writing an entity change](Entity%20changes.md?bookmark=writing-an-entity-change).
*   If the option is missing, both statements change nothing. In this case, insert the row first, with the `isSynced` that the [Option reference](Option%20reference.md) gives for it.
*   Use only a value that the [Option reference](Option%20reference.md) allows. Trilium doesn't check the options when it loads them, and only some features replace a wrong value with the default.
*   Don't add options with new names. A program can keep its own settings in the [labels](Attributes.md) of a note.
*   Some options [must not be changed](Writing%20to%20a%20database.md?bookmark=what-a-program-must-not-change) at all.